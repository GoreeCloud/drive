// SPDX-License-Identifier: Apache-2.0
package com.goreecloud.drive

import java.net.URI
import java.util.concurrent.CancellationException
import org.junit.Assert.*
import org.junit.Test

class SubtreeSearchTest {
    private val space = "storage${'$'}space"
    private val root = space
    private val child = "$space!child"
    private val nested = "$space!nested"
    private fun folder(id: String, name: String = "Folder") = GraphEntry(id, name, GraphKind.Folder, null)
    private fun file(id: String, name: String = "Report") = GraphEntry(id, name, GraphKind.File, 3L)
    private fun scan(tree: Map<String, List<GraphEntry>>, query: String = "report") =
        scanSubtree(space, root, query, {}) { parent, _ -> tree.getValue(parent) }
    private fun failure(code: String, action: () -> Unit) =
        assertEquals(code, assertThrows(GraphFailure::class.java) { action() }.code)

    @Test fun matchesAndParentPaths() {
        val direct = file("$space!direct", "Report.txt")
        val target = file("$space!target", "Café Report.md")
        val report = scan(mapOf(root to listOf(folder(child, "Projects"), direct),
            child to listOf(folder(nested, "2026")), nested to listOf(target)), "REPORT")
        assertEquals(3, report.folders)
        assertEquals(4, report.inspected)
        assertFalse(report.limited)
        assertEquals(listOf(direct, target), report.results.map { it.record })
        assertEquals(listOf(child, nested), report.results.last().path.map { it.id })
        assertEquals(nested, report.results.last().parentId)
        assertEquals(setOf(child, nested), report.discovered)
        assertEquals(1, scan(mapOf(root to listOf(target)), "CAFE\u0301").results.size)
    }

    @Test fun invalidQueryAndScopeBeforeIo() {
        for (q in listOf("", " ", "x".repeat(257)))
            failure("invalid") { scanSubtree(space, root, q, {}) { _, _ -> error("unexpected IO") } }
        failure("invalid") { scanSubtree(space, "foreign", "report", {}) { _, _ -> error("unexpected IO") } }
    }

    @Test fun foreignAndRepeatedIdentitiesRefused() {
        for (records in listOf(listOf(file("other${'$'}space!file")), listOf(folder(root)),
            listOf(folder(child), file(child)), listOf(file("$space!"))))
            failure("invalid") { scan(mapOf(root to records)) }
        failure("invalid") { scan(mapOf(root to listOf(folder(child)), child to listOf(folder(child)))) }
    }

    @Test fun unsupportedFacetNotTraversed() {
        val item = GraphEntry(child, "Report", GraphKind.Other, null)
        val report = scan(mapOf(root to listOf(item)))
        assertEquals(1, report.folders)
        assertEquals(emptySet<String>(), report.discovered)
    }

    @Test fun countCapsExplicitlyPartial() {
        val folders = (0 until 40).map { folder("$space!f$it") }
        val report = scan(mapOf(root to folders) + folders.associate { it.id to emptyList() }, "Folder")
        assertTrue(report.limited)
        assertEquals(32, report.folders)
        val hits = scan(mapOf(root to (0 until 150).map { file("$space!x$it") }))
        assertEquals(100, hits.results.size)
        assertTrue(hits.limited)
        val items = listOf(folder(child)) + (0 until 4999).map { file("$space!x$it", "Other") }
        val capped = scan(mapOf(root to items))
        assertTrue(capped.limited)
        assertEquals(5000, capped.inspected)
        assertEquals(1, capped.folders)
    }

    @Test fun depthCap() {
        val tree = mutableMapOf<String, List<GraphEntry>>()
        var parent = root
        repeat(17) {
            val id = "$space!depth$it"
            tree[parent] = listOf(folder(id))
            parent = id
        }
        val report = scan(tree)
        assertTrue(report.limited)
        assertEquals(16, report.folders)
    }

    @Test fun deadlineAndCancellation() {
        var now = 0L
        failure("network") {
            scanSubtree(space, root, "report", {}, clock = { now }) { _, _ ->
                now = 30_000_000_000L; emptyList()
            }
        }
        var cancelled = false
        assertThrows(CancellationException::class.java) {
            scanSubtree(space, root, "report", { if (cancelled) throw CancellationException() }) { _, _ ->
                cancelled = true; emptyList()
            }
        }
    }

    private fun response(vararg entries: String) =
        GraphReply(200, "application/json", """{"value":[${entries.joinToString(",")}]}""".toByteArray())
    private fun folderJson(id: String) = """{"id":"$id","name":"Folder","folder":{}}"""
    private fun fileJson(id: String) = """{"id":"$id","name":"Report","file":{},"size":3}"""
    private fun spaces() = response("""{"id":"$space","name":"Space","root":{"id":"$root"}}""")
    private fun session(vararg replies: GraphReply): GraphSession {
        val queue = ArrayDeque(replies.toList())
        return GraphSession("https://drive.example.test", "fixture.token", GraphTransport { _: URI, _, guard ->
            guard(); queue.removeFirst()
        })
    }

    @Test fun sessionSearchAdmitsParentsNotFiles() {
        val direct = "$space!direct"
        val target = "$space!target"
        val s = session(spaces(), response(folderJson(child), fileJson(direct)),
            response(folderJson(child), fileJson(direct)), response(folderJson(nested)),
            response(fileJson(target)), response(fileJson(target)))
        s.listSpaces(); s.listChildren(space, root)
        failure("denied") { s.searchSubtree(space, child, "report") }
        val report = s.searchSubtree(space, root, "report")
        assertEquals(2, report.results.size)
        assertTrue(s.canDownload(space, direct))
        assertFalse(s.canDownload(space, target))
        s.listChildren(space, nested)
        assertTrue(s.canDownload(space, target))
        assertFalse(s.canDownload(space, direct))
    }

    @Test fun failedSearchDoesNotAdmitNestedFolders() {
        val s = session(spaces(), response(folderJson(child)), response(folderJson(child)),
            response(folderJson(nested)), GraphReply(403, null, byteArrayOf()))
        s.listSpaces(); s.listChildren(space, root)
        failure("denied") { s.searchSubtree(space, root, "report") }
        failure("denied") { s.listChildren(space, nested) }
    }

    @Test fun cancelledSessionSearchPublishesNoNestedAdmission() {
        var calls = 0
        var cancelled = false
        val s = GraphSession("https://drive.example.test", "fixture.token", GraphTransport { _, _, _ ->
            when (++calls) {
                1 -> spaces()
                2, 3, 6 -> response(folderJson(child))
                4 -> response(folderJson(nested))
                5 -> { cancelled = true; response(fileJson("$space!target")) }
                else -> error("Unexpected request")
            }
        })
        s.listSpaces(); s.listChildren(space, root)
        assertThrows(CancellationException::class.java) {
            s.searchSubtree(space, root, "report") { if (cancelled) throw CancellationException() }
        }
        assertEquals(5, calls)
        failure("denied") { s.listChildren(space, nested) }
        assertFalse(s.canDownload(space, "$space!target"))
        assertEquals(child, s.listChildren(space, root).single().id)
        assertEquals(6, calls)
    }

    @Test fun paginatedDescendantFailsWithoutPublishingAdmission() {
        val incomplete = GraphReply(200, "application/json",
            """{"value":[],"@odata.nextLink":"https://untrusted.example.test/"}""".toByteArray())
        val s = session(spaces(), response(folderJson(child)), response(folderJson(child)),
            response(folderJson(nested)), incomplete, response(folderJson(child)))
        s.listSpaces(); s.listChildren(space, root)
        failure("incomplete") { s.searchSubtree(space, root, "report") }
        failure("denied") { s.listChildren(space, nested) }
        assertEquals(child, s.listChildren(space, root).single().id)
    }

    @Test fun failedNavigationInvalidatesCurrentSearchRoot() {
        val s = session(spaces(), response(folderJson(child)), GraphReply(404, null, byteArrayOf()))
        s.listSpaces(); s.listChildren(space, root)
        failure("denied") { s.listChildren(space, child) }
        failure("denied") { s.searchSubtree(space, root, "report") }
        failure("denied") { s.searchSubtree(space, child, "report") }
    }

    @Test fun closeFencesDelayedResult() {
        lateinit var s: GraphSession
        var calls = 0
        s = GraphSession("https://drive.example.test", "fixture.token", GraphTransport { _, _, _ ->
            when (++calls) {
                1 -> spaces()
                2 -> response(folderJson(child))
                else -> { s.close(); response(folderJson(child)) }
            }
        })
        s.listSpaces(); s.listChildren(space, root)
        failure("session") { s.searchSubtree(space, root, "report") }
        failure("session") { s.listChildren(space, child) }
    }
}
