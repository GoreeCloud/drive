// SPDX-License-Identifier: Apache-2.0
package com.goreecloud.drive

import java.io.InputStream
import java.io.OutputStream
import java.net.Proxy
import java.net.URI
import java.security.MessageDigest
import java.util.concurrent.CancellationException
import javax.net.ssl.HttpsURLConnection

internal const val DOWNLOAD_MAX_BYTES = 16 * 1024 * 1024

internal data class DownloadReply(val status: Int, val fileId: String?, val length: String?,
    val range: String?, val encoding: String?, val body: ByteArray)
internal fun interface DownloadTransport {
    fun get(url: URI, token: String, size: Int, checkActive: () -> Unit): DownloadReply
}

internal fun downloadFailure(code: String, message: String): Nothing = throw GraphFailure(code, message)

internal fun validateDownloadHeaders(reply: DownloadReply, id: String, size: Int) {
    if (reply.fileId != id) downloadFailure("invalid", "Download resource identity differs.")
    if (reply.range != null) downloadFailure("invalid", "Partial response refused.")
    if (reply.encoding != null && !reply.encoding.equals("identity", true))
        downloadFailure("invalid", "Unsupported download encoding.")
    if (reply.length != null && (!reply.length.matches(Regex("[0-9]+")) || reply.length.toLongOrNull() != size.toLong()))
        downloadFailure("invalid", "Download size differs from inventory.")
}

internal fun readDownload(input: InputStream, size: Int, checkActive: () -> Unit): ByteArray {
    require(size in 0..DOWNLOAD_MAX_BYTES)
    val bytes = ByteArray(size)
    var offset = 0
    var empty = 0
    while (offset < size) {
        checkActive()
        val n = input.read(bytes, offset, minOf(65536, size - offset))
        if (n < 0) downloadFailure("invalid", "Incomplete download.")
        if (n == 0) {
            if (++empty >= 100) downloadFailure("invalid", "Download stopped making progress.")
        } else {
            empty = 0; offset += n
        }
    }
    checkActive()
    if (input.read() != -1) downloadFailure("invalid", "Download exceeds expected size.")
    checkActive()
    return bytes
}

internal object HttpsDownloadTransport : DownloadTransport {
    override fun get(url: URI, token: String, size: Int, checkActive: () -> Unit): DownloadReply {
        checkActive()
        val started = System.nanoTime()
        val guard = {
            checkActive()
            if (System.nanoTime() - started > 30_000_000_000L)
                downloadFailure("network", "Download timed out.")
        }
        val conn = url.toURL().openConnection(Proxy.NO_PROXY) as HttpsURLConnection
        try {
            conn.instanceFollowRedirects = false
            conn.useCaches = false
            conn.requestMethod = "GET"
            conn.connectTimeout = 10000
            conn.readTimeout = 10000
            conn.setRequestProperty("Authorization", "Bearer $token")
            conn.setRequestProperty("Accept", "application/octet-stream")
            conn.setRequestProperty("Accept-Encoding", "identity")
            conn.setRequestProperty("Cache-Control", "no-store")
            val status = conn.responseCode
            guard()
            val reply = DownloadReply(status, conn.getHeaderField("OC-FileId"),
                conn.getHeaderField("Content-Length"), conn.getHeaderField("Content-Range"),
                conn.getHeaderField("Content-Encoding"), byteArrayOf())
            if (status != 200) return reply
            // URI.path is decoded; the session constructs the fixed resource path.
            validateDownloadHeaders(reply, url.path.removePrefix("/dav/spaces/"), size)
            return reply.copy(body = conn.inputStream.use { readDownload(it, size, guard) })
        } finally { conn.disconnect() }
    }
}

internal class VerifiedDownload private constructor(private val bytes: ByteArray, val digest: String) {
    val size: Int get() = bytes.size
    fun textPreview(): String {
        if (size > 65536) downloadFailure("invalid", "Text preview is limited to 64 KiB.")
        val text = try {
            Charsets.UTF_8.newDecoder().onMalformedInput(java.nio.charset.CodingErrorAction.REPORT)
                .onUnmappableCharacter(java.nio.charset.CodingErrorAction.REPORT)
                .decode(java.nio.ByteBuffer.wrap(bytes)).toString().removePrefix("\uFEFF")
        } catch (_: Exception) { downloadFailure("invalid", "Content is not supported plain text.") }
        if (text.any { it.code in 0..8 || it.code in 11..12 || it.code in 14..31 ||
            it.code in 127..159 || it.code in 0x202a..0x202e || it.code in 0x2066..0x2069 })
            downloadFailure("invalid", "Content is not supported plain text.")
        return text
    }
    fun writeTo(output: OutputStream, checkActive: () -> Unit = {}) {
        val chunk = ByteArray(minOf(65536, bytes.size))
        var offset = 0
        try {
            while (offset < bytes.size) {
                checkActive()
                val count = minOf(chunk.size, bytes.size - offset)
                bytes.copyInto(chunk, 0, offset, offset + count)
                output.write(chunk, 0, count)
                offset += count
            }
            checkActive()
            output.flush()
            checkActive()
        } finally { chunk.fill(0) }
    }

    // Stream the selected destination, never trusting a provider's reported size.
    fun verifyPersisted(input: InputStream, checkActive: () -> Unit = {}) {
        val hash = MessageDigest.getInstance("SHA-256")
        val buffer = ByteArray(65536)
        var total = 0
        var stalls = 0
        try {
            while (total < size) {
                checkActive()
                val requested = minOf(buffer.size, size - total)
                val n = input.read(buffer, 0, requested)
                if (n < 0) downloadFailure("save-readback", "Saved file is shorter than expected.")
                if (n > requested) downloadFailure("save-readback", "Invalid destination read.")
                if (n == 0) {
                    if (++stalls >= 100) downloadFailure("save-readback", "Destination read made no progress.")
                    continue
                }
                stalls = 0
                hash.update(buffer, 0, n)
                total += n
            }
            checkActive()
            if (input.read() != -1) downloadFailure("save-readback", "Saved file is larger than expected.")
            checkActive()
            val actual = hash.digest().joinToString("") { "%02x".format(it) }
            if (actual != digest) downloadFailure("save-readback", "Saved file fingerprint differs.")
        } finally { buffer.fill(0) }
    }

    // Close output before reopening the exact selected document for verification.
    // No deletion, rollback, or automatic retry on an uncertain provider result.
    fun saveAndVerify(openOutput: () -> OutputStream?, openInput: () -> InputStream?,
        checkActive: () -> Unit = {}) {
        checkActive()
        try {
            (openOutput() ?: downloadFailure("save-write", "Destination unavailable.")).use {
                writeTo(it, checkActive)
            }
        } catch (cancelled: CancellationException) { throw cancelled }
        catch (_: Exception) {
            downloadFailure("save-write", "Save failed. The provider may contain an incomplete file.")
        }
        checkActive()
        try {
            (openInput() ?: downloadFailure("save-readback", "Destination cannot be reopened.")).use {
                verifyPersisted(it, checkActive)
            }
        } catch (cancelled: CancellationException) { throw cancelled }
        catch (failure: GraphFailure) { throw failure }
        catch (_: Exception) {
            downloadFailure("save-readback", "Destination readback failed; saved content is unconfirmed.")
        }
        checkActive()
    }
    companion object {
        fun verify(bytes: ByteArray, expected: String): VerifiedDownload {
            if (!expected.matches(Regex("[a-fA-F0-9]{64}")))
                downloadFailure("invalid", "A trusted SHA-256 fingerprint is required.")
            if (bytes.size > DOWNLOAD_MAX_BYTES) downloadFailure("invalid", "Download exceeds size limit.")
            // Defensive copy: verified bytes cannot be changed through a retained transport buffer.
            val owned = bytes.copyOf()
            val hash = MessageDigest.getInstance("SHA-256").digest(owned).joinToString("") { "%02x".format(it) }
            if (!hash.equals(expected, true)) downloadFailure("integrity", "Fingerprint mismatch; file not saved.")
            return VerifiedDownload(owned, hash)
        }
    }
}

internal fun safeDownloadName(name: String): String {
    val cleaned = name.map { if (it in "<>:\"/\\|?*" || it.code < 32 || it.code == 127) '_' else it }
        .joinToString("").trimEnd('.', ' ').take(160)
    return "drive-" + cleaned.ifBlank { "file" }
}
