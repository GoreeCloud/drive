// SPDX-License-Identifier: Apache-2.0
package com.goreecloud.drive

import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.net.Proxy
import java.net.URI
import java.net.URLEncoder
import java.nio.ByteBuffer
import java.nio.charset.CodingErrorAction
import java.util.concurrent.atomic.AtomicBoolean
import javax.net.ssl.HttpsURLConnection
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

internal const val GRAPH_MAX_BODY = 4 * 1024 * 1024
private const val MAX_PROCESSING_WAITS = 20
private val resourceId = Regex("[A-Za-z0-9_$!.@+\\-]{1,512}")
private val bearer = Regex("[A-Za-z0-9._~+/\\-]{1,8192}={0,2}")
internal class GraphFailure(val code: String, message: String) : Exception(message)
private fun reject(code: String, message: String): Nothing = throw GraphFailure(code, message)
internal data class GraphSpace(val id: String, val name: String, val root: String)
internal enum class GraphKind { Folder, File, Other }
internal data class GraphEntry(val id: String, val name: String, val kind: GraphKind, val size: Long?)
internal data class GraphReply(val status: Int, val contentType: String?, val body: ByteArray)
internal fun interface GraphTransport {
    fun get(url: URI, token: String, checkActive: () -> Unit): GraphReply
}
internal fun graphOrigin(input: String): URI {
    val uri = try { URI(input) } catch (_: Exception) { reject("invalid", "Enter a valid HTTPS server origin.") }
    if (input.length > 2048 || uri.scheme != "https" || uri.host.isNullOrBlank() || uri.rawUserInfo != null ||
        uri.rawQuery != null || uri.rawFragment != null || !uri.rawPath.isNullOrEmpty() ||
        uri.port !in -1..65535 || uri.port == 0 || uri.rawAuthority.endsWith(":") ||
        uri.host.endsWith(".") || !input.all { it.code in 33..126 })
        reject("invalid", "Enter only an HTTPS origin, without a path, query or credentials.")
    return uri
}
private fun id(value: Any?): String {
    if (value !is String || !resourceId.matches(value) || value == "." || value == "..")
        reject("invalid", "Unsupported resource identifier.")
    return value
}
private fun label(value: Any?): String {
    if (value !is String || value.isEmpty() || value.length > 1024 ||
        value.any { it.code < 32 || it.code == 127 || it.code in 0x202a..0x202e || it.code in 0x2066..0x2069 })
        reject("invalid", "Invalid resource name.")
    return value
}
private fun segment(value: String): String = URLEncoder.encode(id(value), "UTF-8")
internal fun readGraphBytes(input: InputStream, checkActive: () -> Unit): ByteArray {
    val out = ByteArrayOutputStream()
    val buffer = ByteArray(32 * 1024)
    var empty = 0
    while (true) {
        checkActive()
        val n = input.read(buffer, 0, minOf(buffer.size, GRAPH_MAX_BODY - out.size() + 1))
        if (n < 0) break
        if (n == 0) {
            if (++empty >= 100) reject("invalid", "Graph response stopped making progress.")
            continue
        }
        empty = 0
        if (n > GRAPH_MAX_BODY - out.size()) reject("invalid", "Graph response exceeds size limit.")
        out.write(buffer, 0, n)
    }
    checkActive()
    return out.toByteArray()
}
private fun isJson(type: String?): Boolean = type?.substringBefore(';')?.trim()?.equals("application/json", true) == true
internal object HttpsGraphTransport : GraphTransport {
    override fun get(url: URI, token: String, checkActive: () -> Unit): GraphReply {
        checkActive()
        val started = System.nanoTime()
        val guard = {
            checkActive()
            if (System.nanoTime() - started > 15_000_000_000L) reject("network", "Graph request timed out.")
        }
        // Platform TLS verification; no custom trust manager, redirects or proxy.
        val conn = url.toURL().openConnection(Proxy.NO_PROXY) as HttpsURLConnection
        try {
            conn.instanceFollowRedirects = false
            conn.useCaches = false
            conn.requestMethod = "GET"
            conn.connectTimeout = 10000
            conn.readTimeout = 10000
            conn.setRequestProperty("Authorization", "Bearer $token")
            conn.setRequestProperty("Accept", "application/json")
            conn.setRequestProperty("Cache-Control", "no-store")
            conn.setRequestProperty("Accept-Encoding", "identity")
            val status = conn.responseCode
            guard()
            if (status != 200) return GraphReply(status, null, byteArrayOf())
            val declared = conn.getHeaderField("Content-Length")
            if (declared != null && (declared.toLongOrNull()?.let { it in 0..GRAPH_MAX_BODY.toLong() } != true))
                reject("invalid", "Graph response exceeds size limit.")
            val encoding = conn.getHeaderField("Content-Encoding")
            if (encoding != null && !encoding.equals("identity", ignoreCase = true))
                reject("invalid", "Unsupported Graph response encoding.")
            val contentType = conn.contentType
            if (!isJson(contentType)) reject("invalid", "Graph did not return JSON.")
            val bytes = conn.inputStream.use { readGraphBytes(it, guard) }
            if (declared != null && declared.toLong() != bytes.size.toLong())
                reject("invalid", "Interrupted Graph response.")
            return GraphReply(status, contentType, bytes)
        } finally {
            conn.disconnect()
        }
    }
}
// Bound nesting before calling the recursive platform parser. Reject extensions
// that would defeat the lexical quote/bracket check (single quotes and comments).
private fun checkJsonStructure(text: String) {
    val stack = ArrayDeque<Char>()
    var quoted = false
    var escaped = false
    for (c in text) {
        if (c == '\u0000') reject("invalid", "Invalid Graph JSON.")
        if (quoted) {
            if (c.code < 32) reject("invalid", "Invalid Graph JSON string.")
            if (escaped) escaped = false
            else if (c == '\\') escaped = true
            else if (c == '"') quoted = false
        } else when (c) {
            '"' -> quoted = true
            '\'', '/', '#', ';', '=' -> reject("invalid", "Unsupported Graph JSON syntax.")
            '{', '[' -> {
                if (stack.size >= 64) reject("invalid", "Graph JSON nesting limit exceeded.")
                stack.addLast(c)
            }
            '}', ']' -> {
                val want = if (c == '}') '{' else '['
                if (stack.removeLastOrNull() != want) reject("invalid", "Invalid Graph JSON structure.")
            }
        }
    }
    if (quoted || stack.isNotEmpty()) reject("invalid", "Incomplete Graph JSON.")
}

private data class GraphPage(val entries: List<JSONObject>, val next: String?)
private const val FOLDER_PAGE_QUERY = "?gc-page-size=200"
private val folderContinuation = Regex("""\?gc-page-size=200&gc-page-token=([1-9][0-9]{0,3})\.([0-9a-f]{64})""")

private fun entries(reply: GraphReply, spaces: Boolean): GraphPage {
    if (!isJson(reply.contentType) || reply.body.size > GRAPH_MAX_BODY)
        reject("invalid", "Invalid or oversized Graph response.")
    val parsed = try {
        val text = Charsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT)
            .onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(reply.body)).toString()
        checkJsonStructure(text)
        val tokener = JSONTokener(text)
        val result = tokener.nextValue()
        if (tokener.nextClean() != '\u0000') reject("invalid", "Trailing Graph response content.")
        result
    } catch (_: Exception) { reject("invalid", "Malformed Graph response.") }
    if (spaces && parsed == JSONObject.NULL) return GraphPage(emptyList(), null)
    if (parsed !is JSONObject) reject("invalid", "Invalid Graph response.")
    val pagingKeys = parsed.keys().asSequence().filter {
        it.contains("nextlink", true) || it.contains("skiptoken", true) || it.contains("deltalink", true)
    }.toList()
    val next = if (pagingKeys.isEmpty()) null else {
        if (spaces || pagingKeys != listOf("@odata.nextLink"))
            reject("incomplete", "Unsupported Graph continuation.")
        val link = parsed.opt("@odata.nextLink") as? String
        if (link == null || link.length > 120 || !folderContinuation.matches(link))
            reject("incomplete", "Unsupported folder continuation.")
        link
    }
    val value = if (parsed.has("value")) parsed.opt("value") else if (parsed.length() == 0) JSONArray() else null
    if (value !is JSONArray || value.length() > 5000) reject("invalid", "Invalid or oversized Graph inventory.")
    val seen = HashSet<String>()
    return GraphPage(List(value.length()) { index ->
        val item = value.opt(index) as? JSONObject ?: reject("invalid", "Invalid Graph item.")
        if (!seen.add(id(item.opt("id")))) reject("invalid", "Duplicate resource identifier.")
        item
    }, next)
}
internal class GraphSession(
    origin: String, token: String, private val transport: GraphTransport = HttpsGraphTransport,
    private val downloadTransport: DownloadTransport = HttpsDownloadTransport,
    private val processingDelayMillis: Long = 500,
    private val rangeTransport: RangeTransport = HttpsRangeTransport,
    developmentWrites: Boolean = false, private val uploadTransport: UploadTransport = HttpsUploadTransport
) {
    private val origin = graphOrigin(origin)
    private val writesEnabled = developmentWrites && localUploadOrigin(this.origin)
    private val lock = Any()
    private val busy = AtomicBoolean(false)
    private var secret = token.also {
        if (!bearer.matches(it)) reject("invalid", "Enter a valid development access token.")
    }
    private var closed = false
    private var currentFolder: Pair<String, String>? = null
    private var inventory: List<GraphEntry> = emptyList()
    private val allowed = HashMap<String, MutableSet<String>>()
    private data class AdmittedFile(val space: String, val size: Int)
    private val files = HashMap<String, AdmittedFile>()
    private var continuity: ContinuityCheckpoint? = null
    private fun discardContinuity() { continuity?.discard(); continuity = null }
    fun clearContinuity() = synchronized(lock) { if (!busy.get()) discardContinuity() }
    fun close(): Unit = synchronized(lock) { closed = true; upload.discard(); secret = ""; currentFolder = null; inventory = emptyList(); allowed.clear(); files.clear(); discardContinuity() }
    fun canResume(space: String, item: String): Boolean = synchronized(lock) {
        !closed && files[item]?.let { it.space == space && it.size > 0 } == true
    }
    fun canDownload(space: String, item: String): Boolean = synchronized(lock) {
        !closed && files[item]?.space == space
    }
    private fun ensureOpen() = synchronized(lock) {
        if (closed) reject("session", "Session closed.")
    }
    private fun <T> serial(action: () -> T): T {
        ensureOpen()
        if (!busy.compareAndSet(false, true)) reject("busy", "Another Graph request is active.")
        try { return action() } finally { busy.set(false) }
    }
    private fun request(path: String, checkActive: () -> Unit): GraphReply {
        val token = synchronized(lock) { ensureOpen(); secret }
        val guard = { checkActive(); ensureOpen() }
        guard()
        val result = try { transport.get(URI(origin.toString() + "/graph/v1.0" + path), token, guard) }
        catch (e: GraphFailure) { throw e }
        catch (e: java.util.concurrent.CancellationException) { throw e }
        catch (_: Exception) { reject("network", "Graph request failed.") }
        guard()
        when (result.status) {
            200 -> return result
            401 -> { close(); reject("session", "Access token rejected or expired.") }
            403, 404 -> reject("denied", "Resource unavailable or access denied.")
            409 -> reject("stale", "Folder changed during enumeration; refresh and try again.")
            in 300..399 -> reject("network", "Unexpected Graph redirect.")
            else -> reject("network", "Graph request failed (HTTP ${result.status}).")
        }
    }
    fun listSpaces(checkActive: () -> Unit = {}): List<GraphSpace> = serial {
        if (upload.state() != null) reject("busy", "Resolve the existing upload first.")
        synchronized(lock) { ensureOpen(); currentFolder = null; inventory = emptyList(); allowed.clear(); files.clear(); discardContinuity() }
        val result = entries(request("/me/drives", checkActive), true).entries.map {
            val root = it.opt("root") as? JSONObject ?: reject("invalid", "Missing space root.")
            GraphSpace(id(it.opt("id")), label(it.opt("name")), id(root.opt("id")))
        }
        synchronized(lock) {
            checkActive(); ensureOpen()
            result.forEach { allowed[it.id] = mutableSetOf(it.root) }
        }
        result
    }
    fun listChildren(space: String, folder: String, checkActive: () -> Unit = {}): List<GraphEntry> = serial {
        if (upload.state() != null) reject("busy", "Resolve the existing upload first.")
        id(space); id(folder)
        synchronized(lock) {
            ensureOpen()
            if (allowed[space]?.contains(folder) != true) reject("denied", "Choose a discovered space and folder.")
            currentFolder = null; inventory = emptyList(); files.clear(); discardContinuity()
        }
        val result = readChildren(space, folder, checkActive)
        synchronized(lock) {
            checkActive(); ensureOpen()
            val scope = allowed[space] ?: reject("session", "Space discovery changed.")
            val additions = result.filter { it.kind == GraphKind.Folder && it.id !in scope }
            if (allowed.values.sumOf { it.size } + additions.size > 50000) reject("invalid", "Session folder limit reached.")
            scope.addAll(additions.map { it.id })
            for (entry in result) {
                val suffix = entry.id.removePrefix("$space!")
                if (entry.kind == GraphKind.File && entry.size != null && entry.size in 0..DOWNLOAD_MAX_BYTES.toLong() &&
                    space.count { it == '$' } == 1 && !space.startsWith('$') && !space.endsWith('$') && '!' !in space &&
                    entry.id.startsWith("$space!") && suffix.isNotEmpty() && '!' !in suffix && '$' !in suffix)
                    files[entry.id] = AdmittedFile(space, entry.size.toInt())
            }
            currentFolder = space to folder; inventory = result.toList()
        }
        result
    }
    private fun readChildren(space: String, folder: String, checkActive: () -> Unit): List<GraphEntry> {
        val path = "/drives/${segment(space)}/items/${segment(folder)}/children"
        val records = mutableListOf<GraphEntry>()
        val seen = HashSet<String>()
        var previous: String? = null
        var digest: String? = null
        var query = FOLDER_PAGE_QUERY
        var totalBytes = 0L
        val started = System.nanoTime()
        val guard = {
            checkActive(); ensureOpen()
            if (System.nanoTime() - started >= 30_000_000_000L)
                reject("network", "Folder enumeration timed out.")
        }
        // The selected origin and collection path are fixed. Only the exact
        // bounded query-only Drive continuation is accepted; no URL resolution.
        repeat(32) { pageIndex ->
            val reply = request(path + query, guard)
            totalBytes += reply.body.size
            if (totalBytes > 32L * 1024 * 1024)
                reject("incomplete", "Folder enumeration exceeds the byte limit.")
            val page = entries(reply, false)
            val paginated = pageIndex > 0 || page.next != null
            if (paginated && page.entries.size !in 1..200)
                reject("incomplete", "Invalid folder page size.")
            if (records.size + page.entries.size > 5000)
                reject("incomplete", "Folder enumeration exceeds the item limit.")
            for (item in page.entries) {
                guard()
                val record = parseChild(item)
                if (!seen.add(record.id) || (paginated && previous?.let { record.id <= it } == true))
                    reject("invalid", "Repeated or unordered folder identity.")
                previous = record.id
                records.add(record)
            }
            val next = page.next ?: run { guard(); return records.toList() }
            val fields = folderContinuation.matchEntire(next)!!.groupValues
            if (fields[1].toInt() != records.size || (digest != null && digest != fields[2]) ||
                records.size >= 5000)
                reject("incomplete", "Folder continuation does not match the current inventory.")
            digest = fields[2]
            query = next
        }
        reject("incomplete", "Folder enumeration exceeds the page limit.")
    }
    private fun parseChild(item: JSONObject): GraphEntry {
        val isFolder = item.opt("folder") is JSONObject
        val isFile = item.opt("file") is JSONObject
        val remote = item.has("remoteItem") && !item.isNull("remoteItem")
        val kind = when {
            !remote && isFolder && !isFile -> GraphKind.Folder
            !remote && isFile && !isFolder -> GraphKind.File
            else -> GraphKind.Other
        }
        val size = if (!item.has("size")) null else when (val n = item.opt("size")) {
            is Int -> n.toLong()
            is Long -> n
            else -> reject("invalid", "Invalid resource size.")
        }
        if (size != null && size < 0) reject("invalid", "Invalid resource size.")
        return GraphEntry(id(item.opt("id")), label(item.opt("name")), kind, size)
    }

    // Discovery is transactional: no nested folder is admitted on failure or cancellation.
    // Existing file-transfer admission is never changed by a search.
    fun searchSubtree(space: String, folder: String, query: String, checkActive: () -> Unit = {}): SubtreeReport = serial {
        synchronized(lock) {
            ensureOpen()
            if (currentFolder != (space to folder))
                reject("denied", "Open the folder to search first.")
        }
        val report = scanSubtree(space, folder, query, checkActive = { checkActive(); ensureOpen() }) {
            parent, guard -> readChildren(space, parent, guard)
        }
        synchronized(lock) {
            checkActive(); ensureOpen()
            if (currentFolder != (space to folder)) reject("session", "Search context changed.")
            val scope = allowed[space] ?: reject("session", "Space discovery changed.")
            val additions = report.discovered.count { it !in scope }
            if (allowed.values.sumOf { it.size } + additions > 50000)
                reject("invalid", "Session folder limit reached.")
            scope.addAll(report.discovered)
        }
        report
    }
    private val upload: UploadEngine = UploadEngine(
        request = { path, method, auth, headers, body, check ->
            val token = synchronized(lock) { ensureOpen(); if (auth) secret else null }
            val guard = { check(); ensureOpen() }
            guard()
            val r = try { uploadTransport.send(URI(origin.toString() + path), method, token, headers, body, guard) }
                catch (e: GraphFailure) { throw e }
                catch (e: java.util.concurrent.CancellationException) { throw e }
                catch (_: Exception) { reject("network", "Transfer request interrupted.") }
            guard()
            if (auth && r.status == 401) { close(); reject("session", "Access token rejected or expired.") }
            r
        },
        list = { space, folder, check -> readChildren(space, folder, check) },
        readback = { item, size, digest, check ->
            val token = synchronized(lock) { ensureOpen(); secret }
            val guard = { check(); ensureOpen() }
            val read = {
                val r = try { downloadTransport.get(URI(origin.toString() + "/dav/spaces/" + segment(item)), token, size, guard) }
                    catch (e: GraphFailure) { throw e }
                    catch (e: java.util.concurrent.CancellationException) { throw e }
                    catch (_: Exception) { reject("network", "Upload readback interrupted.") }
                guard()
                r
            }
            // The backend finishes uploads asynchronously and answers 425 until then.
            // Wait a bounded time for the published content; this never writes.
            var reply = read()
            var waits = 0
            while (reply.status == 425 && waits++ < MAX_PROCESSING_WAITS) {
                Thread.sleep(processingDelayMillis)
                guard()
                reply = read()
            }
            when (reply.status) {
                200 -> Unit
                401 -> { close(); reject("session", "Access token rejected or expired.") }
                425 -> reject("network", "The file is still being processed; retry shortly.")
                408, 429, 500, 502, 503, 504 -> reject("network", "Upload readback interrupted.")
                else -> reject("integrity", "Upload readback not confirmed.")
            }
            validateDownloadHeaders(reply, item, size)
            if (reply.length != size.toString() || reply.body.size != size) reject("integrity", "Upload readback length differs.")
            VerifiedDownload.verify(reply.body, digest)
            guard()
        }
    )
    fun uploadState(): UploadProgress? = upload.state()
    fun canUpload(space: String, parent: String): Boolean = synchronized(lock) {
        writesEnabled && !closed && upload.state() == null && currentFolder == (space to parent) && uploadDestination(space, parent)
    }
    fun startUpload(space: String, parent: String, name: String, bytes: ByteArray,
        onProgress: (UploadProgress) -> Unit = {}, checkActive: () -> Unit = {}): UploadedFile = serial {
        val records = synchronized(lock) {
            if (!canUpload(space, parent)) reject("denied", "Open a disposable HTTPS loopback test destination first.")
            inventory.toList()
        }
        val guard = { checkActive(); ensureOpen() }
        upload.start(space, parent, name, bytes, records, guard, onProgress) {
            synchronized(lock) { ensureOpen(); currentFolder = null; inventory = emptyList(); files.clear(); discardContinuity() }
        }
    }
    fun resumeUpload(onProgress: (UploadProgress) -> Unit = {}, checkActive: () -> Unit = {}): UploadedFile = serial {
        upload.resume({ checkActive(); ensureOpen() }, onProgress)
    }
    fun cancelUpload(checkActive: () -> Unit = {}) = serial { upload.cancel { checkActive(); ensureOpen() } }
    fun resumeVerified(space: String, item: String, expected: String,
        onProgress: (TransferProgress) -> Unit = {}, paused: () -> Boolean = { false },
        checkActive: () -> Unit = {}): VerifiedDownload = serial {
        id(space); id(item)
        if (!expected.matches(Regex("[a-fA-F0-9]{64}"))) reject("invalid", "A trusted SHA-256 fingerprint is required.")
        val digest = expected.lowercase(java.util.Locale.ROOT)
        val (transfer, token) = synchronized(lock) {
            ensureOpen()
            val admitted = files[item]?.takeIf { it.space == space && it.size > 0 }
                ?: reject("denied", "Choose an eligible nonempty file in the current folder.")
            if (continuity?.let { it.space == space && it.item == item && it.size == admitted.size && it.expected == digest } != true) {
                discardContinuity()
                continuity = ContinuityCheckpoint(space, item, admitted.size, digest)
            }
            continuity!! to secret
        }
        val guard = {
            checkActive(); ensureOpen()
            if (paused()) reject("network", "Transfer paused; retry available.")
        }
        val path = URI(origin.toString() + "/dav/spaces/" + segment(item))
        try {
            onProgress(transfer.progress())
            while (true) {
                guard()
                val range = transfer.next() ?: break
                val reply = try { rangeTransport.get(path, token, range, guard) }
                catch (e: GraphFailure) { throw e }
                catch (e: java.util.concurrent.CancellationException) { throw e }
                catch (_: java.io.IOException) { reject("network", "Range interrupted; retry available.") }
                guard()
                when (reply.status) {
                    206 -> Unit
                    401 -> { close(); reject("session", "Access token rejected or expired.") }
                    403, 404 -> reject("denied", "Resource unavailable or access denied.")
                    200, 412, 416 -> reject("stale", "Server did not honor range or version; restart transfer.")
                    408, 425, 429, 500, 502, 503, 504 -> reject("network", "Range interrupted; retry available.")
                    else -> reject("invalid", "Unexpected range response.")
                }
                onProgress(transfer.commit(range, reply))
            }
            guard()
            val result = transfer.finish()
            guard()
            synchronized(lock) { ensureOpen(); discardContinuity() }
            result
        } catch (failure: Exception) {
            if (failure !is GraphFailure || failure.code != "network") synchronized(lock) {
                if (continuity === transfer) discardContinuity()
            }
            throw failure
        }
    }
    fun downloadVerified(space: String, item: String, expected: String, checkActive: () -> Unit = {}): VerifiedDownload = serial {
        id(space); id(item)
        if (!expected.matches(Regex("[a-fA-F0-9]{64}"))) reject("invalid", "A trusted SHA-256 fingerprint is required.")
        val (file, token) = synchronized(lock) {
            ensureOpen()
            discardContinuity()
            val admitted = files[item]?.takeIf { it.space == space }
                ?: reject("denied", "Choose an eligible file in the current folder.")
            admitted to secret
        }
        val guard = { checkActive(); ensureOpen() }
        guard()
        val reply = try {
            downloadTransport.get(URI(origin.toString() + "/dav/spaces/" + segment(item)), token, file.size, guard)
        } catch (e: GraphFailure) { throw e }
        catch (e: java.util.concurrent.CancellationException) { throw e }
        catch (_: Exception) { reject("network", "Download request failed.") }
        guard()
        when (reply.status) {
            200 -> Unit
            401 -> { close(); reject("session", "Access token rejected or expired.") }
            403, 404 -> reject("denied", "Resource unavailable or access denied.")
            else -> reject("network", "Unexpected download response (HTTP ${reply.status}).")
        }
        validateDownloadHeaders(reply, item, file.size)
        if (reply.body.size != file.size) reject("invalid", "Download size differs from inventory.")
        val result = VerifiedDownload.verify(reply.body, expected)
        guard()
        result
    }
}
