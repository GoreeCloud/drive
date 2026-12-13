// SPDX-License-Identifier: Apache-2.0
package com.goreecloud.drive

import java.io.InputStream
import java.net.Proxy
import java.net.URI
import javax.net.ssl.HttpsURLConnection

internal const val RANGE_BYTES = 1024 * 1024
internal data class TransferProgress(val received: Int, val total: Int)
internal data class ByteRange(val start: Int, val end: Int, val total: Int, val etag: String?) {
    val count: Int get() = end - start + 1
}
internal data class RangeReply(val status: Int, val fileId: String?, val range: String?,
    val etag: String?, val length: String?, val encoding: String?, val body: ByteArray)
internal fun interface RangeTransport {
    fun get(url: URI, token: String, range: ByteRange, checkActive: () -> Unit): RangeReply
}
private val strongETag = Regex("\"[\\x21\\x23-\\x7e]{1,256}\"")

internal fun validateRange(reply: RangeReply, id: String, requested: ByteRange) {
    if (reply.fileId != id) downloadFailure("invalid", "Range resource identity differs.")
    if (reply.etag == null || !strongETag.matches(reply.etag) ||
        (requested.etag != null && requested.etag != reply.etag))
        downloadFailure("stale", "Missing or changed strong ETag; restart transfer.")
    if (reply.range != "bytes ${requested.start}-${requested.end}/${requested.total}")
        downloadFailure("invalid", "Range bounds differ.")
    if (reply.length != null && (!reply.length.matches(Regex("[0-9]+")) ||
            reply.length.toLongOrNull() != requested.count.toLong()))
        downloadFailure("invalid", "Range length differs.")
    if (reply.encoding != null && !reply.encoding.equals("identity", true))
        downloadFailure("invalid", "Encoded ranges are unsupported.")
}

internal fun readRange(input: InputStream, count: Int, checkActive: () -> Unit): ByteArray {
    require(count in 1..RANGE_BYTES)
    val bytes = ByteArray(count)
    var offset = 0
    var stalls = 0
    try {
        while (offset < count) {
            checkActive()
            val requested = minOf(65536, count - offset)
            val n = input.read(bytes, offset, requested)
            if (n < 0) downloadFailure("network", "Range interrupted; retry available.")
            if (n > requested) downloadFailure("invalid", "Invalid range read.")
            if (n == 0) {
                if (++stalls >= 100) downloadFailure("network", "Range stopped making progress.")
            } else { stalls = 0; offset += n }
        }
        checkActive()
        if (input.read() != -1) downloadFailure("invalid", "Range exceeds expected length.")
        checkActive()
        return bytes
    } catch (failure: Exception) { bytes.fill(0); throw failure }
}

internal object HttpsRangeTransport : RangeTransport {
    override fun get(url: URI, token: String, range: ByteRange, checkActive: () -> Unit): RangeReply {
        checkActive()
        val started = System.nanoTime()
        val guard = {
            checkActive()
            if (System.nanoTime() - started > 30_000_000_000L)
                downloadFailure("network", "Range timed out; retry available.")
        }
        val connection = url.toURL().openConnection(Proxy.NO_PROXY) as HttpsURLConnection
        try {
            connection.instanceFollowRedirects = false
            connection.useCaches = false
            connection.requestMethod = "GET"
            connection.connectTimeout = 10000
            connection.readTimeout = 10000
            connection.setRequestProperty("Authorization", "Bearer $token")
            connection.setRequestProperty("Accept", "application/octet-stream")
            connection.setRequestProperty("Accept-Encoding", "identity")
            connection.setRequestProperty("Cache-Control", "no-store")
            connection.setRequestProperty("Range", "bytes=${range.start}-${range.end}")
            range.etag?.let {
                connection.setRequestProperty("If-Range", it)
                connection.setRequestProperty("If-Match", it)
            }
            val status = connection.responseCode
            guard()
            val reply = RangeReply(status, connection.getHeaderField("OC-FileId"),
                connection.getHeaderField("Content-Range"), connection.getHeaderField("ETag"),
                connection.getHeaderField("Content-Length"), connection.getHeaderField("Content-Encoding"), byteArrayOf())
            if (status != 206) return reply
            validateRange(reply, url.path.removePrefix("/dav/spaces/"), range)
            return reply.copy(body = connection.inputStream.use { readRange(it, range.count, guard) })
        } finally { connection.disconnect() }
    }
}

// No token, URL, destination or persistent data. Calls are serialized by GraphSession.
// Synchronized methods never call out into the session or user callbacks.
internal class ContinuityCheckpoint(val space: String, val item: String, val size: Int,
    val expected: String) {
    init { require(size in 1..DOWNLOAD_MAX_BYTES) }
    private var bytes: ByteArray? = ByteArray(size)
    private var offset = 0
    private var etag: String? = null
    @Synchronized fun discard() { bytes?.fill(0); bytes = null; offset = 0; etag = null }
    @Synchronized fun progress(): TransferProgress {
        if (bytes == null) downloadFailure("session", "Transfer discarded.")
        return TransferProgress(offset, size)
    }
    @Synchronized fun next(): ByteRange? {
        if (bytes == null) downloadFailure("session", "Transfer discarded.")
        if (offset == size) return null
        return ByteRange(offset, minOf(size - 1, offset + RANGE_BYTES - 1), size, etag)
    }
    @Synchronized fun commit(range: ByteRange, reply: RangeReply): TransferProgress {
        val target = bytes ?: downloadFailure("session", "Transfer discarded.")
        if (range != next()) downloadFailure("invalid", "Transfer checkpoint changed.")
        if (reply.status != 206) downloadFailure("invalid", "Server did not honor requested range.")
        validateRange(reply, item, range)
        if (reply.body.size < range.count) downloadFailure("network", "Range interrupted; retry available.")
        if (reply.body.size != range.count) downloadFailure("invalid", "Range exceeds expected length.")
        reply.body.copyInto(target, offset)
        offset = range.end + 1
        etag = reply.etag
        return TransferProgress(offset, size)
    }
    @Synchronized fun finish(): VerifiedDownload {
        val target = bytes ?: downloadFailure("session", "Transfer discarded.")
        if (offset != size) downloadFailure("invalid", "Transfer is incomplete.")
        return VerifiedDownload.verify(target, expected)
    }
}
