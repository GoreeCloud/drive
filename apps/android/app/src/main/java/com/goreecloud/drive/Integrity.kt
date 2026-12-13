// SPDX-License-Identifier: Apache-2.0
package com.goreecloud.drive

import java.io.InputStream
import java.security.MessageDigest

internal const val MAX_BYTES = 1L shl 30
internal data class IntegrityResult(val digest: String, val bytes: Long, val matches: Boolean?)
internal fun validateExpected(expected: String) {
    require(expected.isEmpty() || expected.matches(Regex("[a-fA-F0-9]{64}"))) {
        "Expected SHA-256 must be 64 hexadecimal characters."
    }
}
internal fun checkIntegrity(
    input: InputStream, expected: String, limit: Long = MAX_BYTES, checkActive: () -> Unit = {}
): IntegrityResult {
    validateExpected(expected)
    require(limit in 1..MAX_BYTES)
    val md = MessageDigest.getInstance("SHA-256")
    val buffer = ByteArray(64 * 1024)
    var total = 0L
    var empty = 0
    while (true) {
        checkActive()
        val n = input.read(buffer, 0, minOf(buffer.size.toLong(), limit - total + 1).toInt())
        if (n == -1) break
        if (n == 0) {
            check(++empty < 100) { "Input stopped making progress." }
            continue
        }
        empty = 0
        total += n
        require(total <= limit) { "File exceeds the integrity size limit." }
        md.update(buffer, 0, n)
    }
    checkActive()
    val digest = md.digest().joinToString("") { "%02x".format(it.toInt() and 0xff) }
    return IntegrityResult(digest, total, if (expected.isEmpty()) null else digest.equals(expected, ignoreCase = true))
}
