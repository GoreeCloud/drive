// SPDX-License-Identifier: Apache-2.0
package com.goreecloud.drive

import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.Proxy
import java.net.URI
import java.util.concurrent.TimeUnit
import okhttp3.CookieJar
import okhttp3.MediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okio.BufferedSink
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/** code: network (may be tried again), session (sign in again), denied, conflict, locked, invalid, stale, integrity, uncertain, cancelled. */
internal class DriveFailure(val code: String, message: String, cause: Throwable? = null) : Exception(message, cause)
internal fun fail(code: String, message: String, cause: Throwable? = null): Nothing = throw DriveFailure(code, message, cause)

internal const val MAX_ANSWER = 4 * 1024 * 1024

internal class HttpAnswer(val status: Int, private val headers: Map<String, List<String>>, val body: ByteArray = byteArrayOf()) {
    /** Null if the header is missing or not unique. */
    fun header(name: String): String? = headers.entries.filter { it.key.equals(name, true) }.flatMap { it.value }.singleOrNull()
}
internal class HttpAsk(
    val method: String, val url: URI, val headers: Map<String, String> = emptyMap(), val body: ByteArray? = null,
    /** Asked with status and headers; a stream takes the content as it arrives instead of keeping it. */
    val stream: ((HttpAnswer) -> OutputStream?)? = null, val limit: Int = MAX_ANSWER
)
/** One request, sent once. IOException stands for "no complete answer". */
internal fun interface Http { @Throws(IOException::class) fun send(ask: HttpAsk): HttpAnswer }

/** The platform decides which certificates are trusted. No redirects, cookies, cache or silent repetition. */
internal class OkHttp(client: OkHttpClient = OkHttpClient()) : Http {
    private val client = client.newBuilder().proxy(Proxy.NO_PROXY).followRedirects(false).followSslRedirects(false)
        .cookieJar(CookieJar.NO_COOKIES).cache(null).retryOnConnectionFailure(false)
        .connectTimeout(15, TimeUnit.SECONDS).readTimeout(30, TimeUnit.SECONDS).writeTimeout(30, TimeUnit.SECONDS).build()

    override fun send(ask: HttpAsk): HttpAnswer {
        if (ask.url.scheme != "https") fail("invalid", "Only HTTPS is supported.")
        val builder = Request.Builder().url(ask.url.toString())
            .header("Cache-Control", "no-store").header("Accept-Encoding", "identity")
        ask.headers.forEach { (name, value) -> builder.header(name, value) }
        val body = ask.body?.let { Bytes(it) } ?: if (ask.method in setOf("POST", "PATCH", "PUT")) Bytes(byteArrayOf()) else null
        return client.newCall(builder.method(ask.method, body).build()).execute().use { answer ->
            val head = HttpAnswer(answer.code, answer.headers.toMultimap())
            val target = ask.stream?.invoke(head)
            val input = answer.body?.byteStream() ?: return head
            if (target != null) { copy(input, target, Long.MAX_VALUE); return head }
            // Nobody reads the content of a refusal or of an answer without content.
            if (answer.code !in 200..299 || ask.method == "HEAD") return head
            val out = ByteArrayOutputStream()
            if (!copy(input, out, ask.limit.toLong())) fail("invalid", "The answer of the server is too large.")
            HttpAnswer(answer.code, answer.headers.toMultimap(), out.toByteArray())
        }
    }
    private fun copy(input: InputStream, out: OutputStream, limit: Long): Boolean {
        val buffer = ByteArray(64 * 1024)
        var left = limit
        while (true) {
            if (Thread.interrupted()) throw java.io.InterruptedIOException()
            val n = input.read(buffer)
            if (n < 0) return true
            if (n > left) return false
            left -= n
            out.write(buffer, 0, n)
        }
    }
    private class Bytes(val bytes: ByteArray) : RequestBody() {
        override fun contentType(): MediaType? = null
        override fun contentLength() = bytes.size.toLong()
        override fun writeTo(sink: BufferedSink) { sink.write(bytes) }
    }
}

/** The https address of a server, without a path. People may leave out "https://". */
internal fun serverOrigin(input: String): URI {
    val text = input.trim().trimEnd('/').let { if ("://" in it) it else "https://$it" }
    val uri = try { URI(text) } catch (_: Exception) { fail("invalid", "Enter the address of your Drive, for example drive.example.org.") }
    val host = uri.host
    if (text.length > 2048 || !text.all { it.code in 33..126 } || uri.scheme != "https" || host.isNullOrBlank() || host.endsWith(".") ||
        uri.rawUserInfo != null || uri.rawQuery != null || uri.rawFragment != null || !uri.rawPath.isNullOrEmpty() ||
        uri.rawAuthority.endsWith(":") || uri.port == 0 || uri.port > 65535)
        fail("invalid", "Enter the address of your Drive, for example drive.example.org.")
    return URI("https://" + host.lowercase(java.util.Locale.ROOT) + if (uri.port > 0 && uri.port != 443) ":${uri.port}" else "")
}

// The platform's parser is recursive and accepts more than JSON. The nesting is limited
// first, and extensions which would defeat this check are refused.
private fun checkStructure(text: String) {
    val stack = ArrayDeque<Char>()
    var quoted = false
    var escaped = false
    for (c in text) {
        if (quoted) {
            if (c.code < 32) fail("invalid", "Invalid answer.")
            if (escaped) escaped = false else if (c == '\\') escaped = true else if (c == '"') quoted = false
        } else when (c) {
            '"' -> quoted = true
            '\u0000', '\'', '/', '#', ';', '=' -> fail("invalid", "Invalid answer.")
            '{', '[' -> { if (stack.size >= 64) fail("invalid", "Invalid answer."); stack.addLast(c) }
            '}', ']' -> if (stack.removeLastOrNull() != if (c == '}') '{' else '[') fail("invalid", "Invalid answer.")
        }
    }
    if (quoted || stack.isNotEmpty()) fail("invalid", "Invalid answer.")
}
/** JSONObject, JSONArray or JSONObject.NULL. */
internal fun parseJson(answer: HttpAnswer): Any {
    if (answer.header("Content-Type")?.substringBefore(';')?.trim()?.equals("application/json", true) != true)
        fail("invalid", "The server did not answer as expected.")
    return try {
        val text = Charsets.UTF_8.newDecoder().decode(java.nio.ByteBuffer.wrap(answer.body)).toString()
        checkStructure(text)
        val reader = JSONTokener(text)
        val value = reader.nextValue()
        if (reader.nextClean() != '\u0000' || value !is JSONObject && value !is JSONArray && value != JSONObject.NULL) fail("invalid", "Invalid answer.")
        value
    } catch (e: Exception) { fail("invalid", "The server did not answer as expected.", e) }
}
internal fun JSONObject.text(name: String): String? = opt(name) as? String
internal fun JSONObject.child(name: String): JSONObject? = opt(name) as? JSONObject
internal fun JSONObject.whole(name: String): Long? = when (val n = opt(name)) { is Int -> n.toLong(); is Long -> n; else -> null }
