// SPDX-License-Identifier: Apache-2.0
package com.goreecloud.drive

import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.net.CookieHandler
import java.net.Proxy
import java.net.URI
import java.text.Normalizer
import java.util.Locale
import javax.net.ssl.HttpsURLConnection
import org.json.JSONObject

internal const val UPLOAD_MAX_BYTES = DOWNLOAD_MAX_BYTES
private const val CHUNK = 1024 * 1024
private const val TUS = "1.0.0"
private fun refusal(code: String, message: String): Nothing = throw GraphFailure(code, message)
private fun uncertain(): Nothing = refusal("uncertain", "Upload outcome unconfirmed. Reconcile the destination before retrying.")
private fun paused(): Nothing = refusal("network", "Upload paused. Resume to check the server offset.")
internal fun localUploadOrigin(origin: URI) = origin.scheme == "https" &&
    origin.host in setOf("localhost", "127.0.0.1", "[::1]")
private val part = Regex("[A-Za-z0-9_.@+\\-]+")
internal fun uploadDestination(space: String, parent: String): Boolean {
    val segments = space.split('$')
    fun safe(s: String) = part.matches(s) && s != "." && s != ".."
    return space.length <= 512 && parent.length <= 512 && segments.size == 2 &&
        segments.all(::safe) && (parent == space ||
        (parent.startsWith("$space!") && safe(parent.substring(space.length + 1))))
}
private fun nameKey(value: String) = Normalizer.normalize(value, Normalizer.Form.NFC).lowercase(Locale.ROOT)
internal fun uploadName(name: String): String {
    if (name.isEmpty() || name != Normalizer.normalize(name, Normalizer.Form.NFC) ||
        name.toByteArray(Charsets.UTF_8).size > 255 || name != name.trim() ||
        name == "." || name == ".." || name.endsWith('.') ||
        name.any { it in "<>:\"/\\|?*%" || it == '\uFFFD' } ||
        name.codePoints().anyMatch { Character.getType(it) in setOf(Character.CONTROL.toInt(), Character.FORMAT.toInt(), Character.SURROGATE.toInt()) } ||
        Regex("(?i)^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\\.|$)").containsMatchIn(name) ||
        Regex("-chunking-[A-Za-z0-9_]+-[0-9]+-[0-9]+$").containsMatchIn(name))
        refusal("invalid", "Choose a portable single file name.")
    return name
}
internal fun readUpload(input: InputStream, guard: () -> Unit = {}): ByteArray {
    val out = ByteArrayOutputStream()
    val buffer = ByteArray(65536)
    var stalls = 0
    try {
        while (true) {
            guard()
            val n = input.read(buffer, 0, minOf(buffer.size, UPLOAD_MAX_BYTES - out.size() + 1))
            if (n < 0) break
            if (n == 0) {
                if (++stalls >= 100) refusal("invalid", "File provider stopped making progress.")
                continue
            }
            stalls = 0
            if (n > UPLOAD_MAX_BYTES - out.size()) refusal("invalid", "Select a file no larger than 16 MiB.")
            out.write(buffer, 0, n)
        }
        guard()
        if (out.size() == 0) refusal("invalid", "Choose a nonempty file.")
        return out.toByteArray()
    } finally { buffer.fill(0) }
}
internal data class UploadReply(val status: Int, val headers: Map<String, String>, val body: ByteArray = byteArrayOf()) {
    fun header(name: String): String? = headers.entries.singleOrNull { it.key.equals(name, true) }?.value
}
internal fun interface UploadTransport {
    fun send(url: URI, method: String, token: String?, headers: Map<String, String>, body: ByteArray?, guard: () -> Unit): UploadReply
}
// Android platform HTTPS transport. No TLS bypass or PATCH method override.
// Device-level support for PATCH must be verified before release.
internal object HttpsUploadTransport : UploadTransport {
    override fun send(url: URI, method: String, token: String?, headers: Map<String, String>, body: ByteArray?, guard: () -> Unit): UploadReply {
        guard()
        if (CookieHandler.getDefault() != null) refusal("invalid", "Shared cookie handling is not supported for test uploads.")
        val started = System.nanoTime()
        val check = { guard(); if (System.nanoTime() - started > 15_000_000_000L) paused() }
        val conn = url.toURL().openConnection(Proxy.NO_PROXY) as HttpsURLConnection
        try {
            conn.instanceFollowRedirects = false
            conn.useCaches = false
            conn.requestMethod = method
            conn.connectTimeout = 10000; conn.readTimeout = 10000
            conn.setRequestProperty("Cache-Control", "no-store")
            conn.setRequestProperty("Accept-Encoding", "identity")
            conn.setRequestProperty("Connection", "close")
            if (token != null) conn.setRequestProperty("Authorization", "Bearer $token")
            headers.forEach { (k, v) -> conn.setRequestProperty(k, v) }
            if (body != null) {
                conn.doOutput = true
                conn.setFixedLengthStreamingMode(body.size)
                conn.outputStream.use { out ->
                    var offset = 0
                    while (offset < body.size) {
                        check()
                        val count = minOf(65536, body.size - offset)
                        out.write(body, offset, count); offset += count
                    }
                }
            }
            val status = conn.responseCode
            check()
            val result = mutableMapOf<String, String>()
            for (name in listOf("Content-Type", "Content-Length", "Content-Encoding", "Tus-Resumable", "Upload-Length", "Upload-Offset", "OC-FileId")) {
                val values = conn.headerFields.entries.filter { it.key?.equals(name, true) == true }.flatMap { it.value }
                if (values.size > 1) uncertain()
                if (values.size == 1) result[name] = values.single()
            }
            val bytes = if (method == "POST" && status == 200) {
                if (result["Content-Encoding"]?.equals("identity", true) == false) uncertain()
                result["Content-Length"]?.let { if (it.toIntOrNull()?.let { n -> n in 0..16384 } != true) uncertain() }
                conn.inputStream.use { input ->
                    val out = ByteArrayOutputStream()
                    val buffer = ByteArray(4096)
                    var stalls = 0
                    while (true) {
                        check()
                        val n = input.read(buffer, 0, minOf(buffer.size, 16384 - out.size() + 1))
                        if (n < 0) break
                        if (n == 0) { if (++stalls >= 100) uncertain(); continue }
                        stalls = 0
                        if (n > 16384 - out.size()) uncertain()
                        out.write(buffer, 0, n)
                    }
                    out.toByteArray()
                }.also { result["Content-Length"]?.let { n -> if (n.toIntOrNull() != it.size) uncertain() } }
            } else byteArrayOf()
            check()
            return UploadReply(status, result, bytes)
        } finally { conn.disconnect() }
    }
}
internal data class UploadProgress(val name: String, val received: Int, val total: Int, val phase: String)
internal data class UploadedFile(val id: String, val name: String, val bytes: Int, val digest: String)
internal class UploadEngine(
    private val request: (String, String, Boolean, Map<String, String>, ByteArray?, () -> Unit) -> UploadReply,
    private val list: (String, String, () -> Unit) -> List<GraphEntry>,
    private val readback: (String, Int, String, () -> Unit) -> Unit
) {
    private class Pending(val space: String, val parent: String, val name: String, val size: Int,
        val digest: String, val previous: Set<String>, @Volatile var bytes: ByteArray?) {
        @Volatile var offset = 0
        var attempted = 0
        var id: String? = null
        @Volatile var path: String? = null
        @Volatile var phase = "initiating"
    }
    @Volatile private var active: Pending? = null
    fun state(): UploadProgress? = active?.let { UploadProgress(it.name, it.offset, it.size, it.phase) }
    fun discard() { active = null }
    private fun guard(a: Pending, check: () -> Unit) {
        check()
        if (active !== a) refusal("session", "Session closed.")
    }
    private fun send(a: Pending, method: String, check: () -> Unit, body: ByteArray? = null, headers: Map<String, String> = emptyMap()): UploadReply {
        guard(a, check)
        val path = a.path ?: uncertain()
        val reply = request(path, method, false, headers + ("Tus-Resumable" to TUS), body) { guard(a, check) }
        guard(a, check)
        return reply
    }
    private fun number(reply: UploadReply, key: String): Int {
        val raw = reply.header(key) ?: uncertain()
        if (!Regex("0|[1-9][0-9]{0,8}").matches(raw)) uncertain()
        return raw.toIntOrNull() ?: uncertain()
    }
    private fun reconcile(a: Pending, check: () -> Unit) {
        val r = send(a, "HEAD", check)
        if (r.status == 404 && a.attempted == a.size && a.id != null) { a.phase = "verify"; return }
        if (r.status in listOf(408, 423, 429, 500, 502, 503, 504)) paused()
        if (r.status == 410) refusal("expired", "Upload expired; staged data may require reconciliation.")
        if (r.status != 200 || r.header("Tus-Resumable") != TUS || number(r, "Upload-Length") != a.size) uncertain()
        val n = number(r, "Upload-Offset")
        if (n !in a.offset..minOf(a.attempted, a.size)) uncertain()
        a.offset = n
        if (n == a.size) { if (a.id == null) uncertain(); a.phase = "verify" }
    }
    private fun run(a: Pending, check: () -> Unit, progress: (UploadProgress) -> Unit): UploadedFile {
        try {
            guard(a, check)
            if (a.phase != "verify") reconcile(a, check)
            while (a.phase != "verify" && a.offset < a.size) {
                guard(a, check)
                val end = minOf(a.offset + CHUNK, a.size)
                a.attempted = end
                val chunk = a.bytes?.copyOfRange(a.offset, end) ?: uncertain()
                val r = try { send(a, "PATCH", check, chunk, mapOf("Upload-Offset" to a.offset.toString(), "Content-Type" to "application/offset+octet-stream")) }
                finally { chunk.fill(0) }
                if (r.status in listOf(408, 409, 423, 429, 500, 502, 503, 504)) paused()
                if (r.status == 410) refusal("expired", "Upload expired; staged data may require reconciliation.")
                if (r.status != 204 || r.header("Tus-Resumable") != TUS || number(r, "Upload-Offset") != end) uncertain()
                val id = r.header("OC-FileId") ?: uncertain()
                if (!uploadDestination(a.space, id) || id == a.space || id == a.parent || id in a.previous || (a.id != null && a.id != id)) uncertain()
                a.id = id; a.offset = end
                if (end == a.size) a.phase = "verify"
                state()?.let(progress)
            }
            a.phase = "verify"; state()?.let(progress)
            val id = a.id ?: uncertain()
            val matches = list(a.space, a.parent) { guard(a, check) }.filter { nameKey(it.name) == nameKey(a.name) }
            if (matches.size != 1 || matches.single().let { it.name != a.name || it.id != id || it.kind != GraphKind.File || it.size != a.size.toLong() }) uncertain()
            readback(id, a.size, a.digest) { guard(a, check) }
            guard(a, check)
            val result = UploadedFile(id, a.name, a.size, a.digest)
            a.bytes?.fill(0); discard()
            return result
        } catch (e: Exception) {
            if (active !== a || e is java.util.concurrent.CancellationException) throw e
            if (e is GraphFailure && e.code == "network") { if (a.phase != "verify") a.phase = "paused"; throw e }
            a.phase = "uncertain"; a.bytes?.fill(0); a.bytes = null; a.path = null
            if (e is GraphFailure && e.code in listOf("session", "expired", "integrity")) throw e
            uncertain()
        }
    }
    fun start(space: String, parent: String, name: String, bytes: ByteArray, records: List<GraphEntry>,
        check: () -> Unit, progress: (UploadProgress) -> Unit, invalidate: () -> Unit): UploadedFile {
        if (active != null) refusal("busy", "Resolve the existing upload first.")
        uploadName(name)
        if (!uploadDestination(space, parent) || bytes.size !in 1..UPLOAD_MAX_BYTES) refusal("invalid", "Unsupported destination or file size.")
        if (records.any { nameKey(it.name) == nameKey(name) }) refusal("conflict", "An item with this name already exists.")
        val owned = bytes.copyOf()
        val digest = java.security.MessageDigest.getInstance("SHA-256").digest(owned).joinToString("") { "%02x".format(it) }
        check()
        val a = Pending(space, parent, name, owned.size, digest, records.map { it.id }.toSet(), owned)
        active = a
        try {
            invalidate(); state()?.let(progress)
            val body = JSONObject().put("item", JSONObject().put("name", name).put("fileSize", a.size).put("@microsoft.graph.conflictBehavior", "fail")).toString().toByteArray()
            val path = "/graph/v1.0/drives/" + java.net.URLEncoder.encode(space, "UTF-8") + "/items/" + java.net.URLEncoder.encode(parent, "UTF-8") + "/createUploadSession"
            val r = request(path, "POST", true, mapOf("Content-Type" to "application/json", "If-None-Match" to "*", "Accept" to "application/json"), body) { guard(a, check) }
            guard(a, check)
            if (r.status in listOf(400, 403, 404, 412, 501, 507)) {
                a.bytes?.fill(0); discard()
                refusal(if (r.status == 412) "conflict" else "denied", "Upload initiation refused. Refresh before retrying.")
            }
            if (r.status != 200 || r.body.size > 16384 || r.header("Content-Type")?.substringBefore(';')?.trim()?.equals("application/json", true) != true) uncertain()
            // Exact Go receipt serialization, ASCII JWT, no duplicate keys or escapes.
            val text = Charsets.UTF_8.newDecoder().decode(java.nio.ByteBuffer.wrap(r.body)).toString().trim()
            val match = Regex("""\{"uploadUrl":"(/data/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)","protocol":"tus","uploadLength":([1-9][0-9]{0,8})\}""").matchEntire(text) ?: uncertain()
            if (match.groupValues[1].length > 8198 || match.groupValues[2].toIntOrNull() != a.size) uncertain()
            a.path = match.groupValues[1]; a.phase = "paused"
        } catch (e: Exception) {
            if (active === a) { a.phase = "uncertain"; a.bytes?.fill(0); a.bytes = null; a.path = null }
            if (e is GraphFailure && e.code == "session") { discard(); throw e }
            if (e is java.util.concurrent.CancellationException || e is GraphFailure && e.code in listOf("conflict", "denied")) throw e
            uncertain()
        }
        return run(a, check, progress)
    }
    fun resume(check: () -> Unit, progress: (UploadProgress) -> Unit): UploadedFile {
        val a = active ?: uncertain()
        if (a.path == null || a.phase !in listOf("paused", "verify")) uncertain()
        return run(a, check, progress)
    }
    fun cancel(check: () -> Unit) {
        val a = active ?: uncertain()
        if (a.path == null || a.phase != "paused") uncertain()
        try {
            reconcile(a, check)
            if (a.phase == "verify" || a.offset >= a.size) uncertain()
            a.phase = "cancelling"
            val r = send(a, "DELETE", check)
            if (r.status != 204 || r.header("Tus-Resumable") != TUS) uncertain()
            a.bytes?.fill(0); discard()
        } catch (e: Exception) {
            if (e is java.util.concurrent.CancellationException || e is GraphFailure && (e.code == "session" || e.code == "network" && a.phase == "paused") || a.phase == "verify") throw e
            a.phase = "uncertain"; a.bytes?.fill(0); a.bytes = null; a.path = null; uncertain()
        }
    }
}
