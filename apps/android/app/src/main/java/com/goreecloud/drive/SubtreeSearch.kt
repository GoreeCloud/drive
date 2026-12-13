// SPDX-License-Identifier: Apache-2.0
package com.goreecloud.drive

import java.text.Normalizer
import java.util.Locale

internal data class SubtreeStep(val id: String, val name: String)
internal data class SubtreeMatch(val record: GraphEntry, val parentId: String, val path: List<SubtreeStep>)
internal data class SubtreeReport(
    val results: List<SubtreeMatch>, val folders: Int, val inspected: Int,
    val limited: Boolean, val discovered: Set<String>
)
private data class SearchParent(val id: String, val path: List<SubtreeStep>)
private val searchSpace = Regex("[A-Za-z0-9_.@+\\-]+\\$[A-Za-z0-9_.@+\\-]+")
private val searchSuffix = Regex("[A-Za-z0-9_.@+\\-]+")
private fun searchName(value: String) = Normalizer.normalize(value, Normalizer.Form.NFC).lowercase(Locale.ROOT)
private fun searchIdentity(space: String, item: String): Boolean =
    space.length <= 512 && item.length <= 512 && searchSpace.matches(space) &&
        (item == space || item.startsWith("$space!") && searchSuffix.matches(item.removePrefix("$space!")))

internal fun scanSubtree(
    space: String, folder: String, query: String, checkActive: () -> Unit,
    clock: () -> Long = System::nanoTime,
    children: (String, () -> Unit) -> List<GraphEntry>
): SubtreeReport {
    if (query.length > 256 || query.isBlank())
        throw GraphFailure("invalid", "Enter a search term of 1–256 characters.")
    if (!searchIdentity(space, folder))
        throw GraphFailure("invalid", "Search requires a supported folder identity.")
    val term = searchName(query.trim())
    val started = clock()
    val guard = {
        checkActive()
        if (clock() - started >= 30_000_000_000L)
            throw GraphFailure("network", "Search timed out.")
    }
    val queue = ArrayDeque<SearchParent>()
    queue.add(SearchParent(folder, emptyList()))
    val seen = hashSetOf(folder)
    val discovered = linkedSetOf<String>()
    val results = mutableListOf<SubtreeMatch>()
    var folders = 0
    var inspected = 0
    var limited = false
    while (queue.isNotEmpty()) {
        guard()
        if (folders >= 32) { limited = true; break }
        val parent = queue.removeFirst()
        val records = children(parent.id, guard)
        guard()
        folders++
        for (record in records) {
            guard()
            if (inspected >= 5000 || results.size >= 100) { limited = true; break }
            inspected++
            if (!searchIdentity(space, record.id) || record.id == space || !seen.add(record.id))
                throw GraphFailure("invalid", "Search encountered an unsupported or repeated resource identity.")
            if (searchName(record.name).contains(term))
                results.add(SubtreeMatch(record, parent.id, parent.path.toList()))
            if (record.kind == GraphKind.Folder) {
                if (parent.path.size >= 15 || queue.size + folders >= 32) limited = true
                else {
                    discovered.add(record.id)
                    queue.add(SearchParent(record.id, parent.path + SubtreeStep(record.id, record.name)))
                }
            }
        }
        if (inspected >= 5000 || results.size >= 100) { limited = true; break }
    }
    guard()
    return SubtreeReport(results.toList(), folders, inspected, limited, discovered.toSet())
}
