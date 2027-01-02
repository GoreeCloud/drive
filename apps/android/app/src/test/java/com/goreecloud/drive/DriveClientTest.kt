// SPDX-License-Identifier: Apache-2.0
package com.goreecloud.drive

import java.io.ByteArrayOutputStream
import java.io.IOException
import java.net.URI
import org.junit.Assert.*
import org.junit.Test

class DriveClientTest {
    private val server = FixtureDrive()
    private val s = server.space
    private val waited = mutableListOf<Long>()
    private val tokens = Tokens(SignIn(server), null, Account(server.origin.toString(), "${server.provider}/o/drive/", "person-1", "Alex", server.access, server.refresh, Long.MAX_VALUE, Long.MAX_VALUE), {})
    private val client = DriveClient(server.origin, server, tokens) { waited += it }
    private fun fails(code: String, action: () -> Unit): DriveFailure = assertThrows(DriveFailure::class.java) { action() }.also { assertEquals(it.message, code, it.code) }
    private fun names(folder: String = s) = client.children(s, folder).map { it.name }
    private fun bytes(n: Int) = ByteArray(n) { (it * 31 + (it shr 8) * 7).toByte() }
    private fun json(text: String) = HttpAnswer(200, mapOf("Content-Type" to listOf("application/json")), text.toByteArray())
    private fun get(name: String, folder: String = s) = client.children(s, folder).single { it.name == name }

    @Test fun spacesLeaveOutWhatOthersShare() {
        val only = client.spaces().single()
        assertEquals(s, only.id); assertTrue(only.personal); assertEquals(20000000000L, only.total)
    }
    @Test fun listsAFolderOverSeveralPages() {
        repeat(9) { server.add("f$it") }
        server.pageSize = 4
        assertEquals(9, client.children(s, s).size)
        assertEquals(3, server.calls.count { it.endsWith("/children") })
        val file = server.add("a.txt", data = bytes(5), modified = 1_700_000_000_000)
        val i = client.children(s, s).single { it.id == file.id }
        assertEquals(Kind.File, i.kind); assertEquals(5L, i.size); assertEquals(1_700_000_000_000, i.modified)
    }
    @Test fun refusesAnswersThatAreNotWhatWasAsked() {
        val item = """{"id":"$s!a","name":"a","folder":{}}"""
        for (body in listOf("[]", """{"value":{}}""", """{"value":[$item,$item]}""", """{"value":[{"id":"$s","name":"a","folder":{}}]}""",
            """{"value":[{"id":"storage${'$'}other!a","name":"a","folder":{}}]}""", """{"value":[{"id":"$s!a/../b","name":"a","folder":{}}]}""",
            """{"value":[{"id":"$s!a","name":"a\u202eb","folder":{}}]}""", """{"value":[{"id":"$s!a","name":"a","file":{},"size":-1}]}""",
            """{"value":[$item],"@odata.nextLink":"https://elsewhere.example/"}""", """{"value":[$item] /* x */}""", "<html>", "[".repeat(100) + "]".repeat(100))) {
            server.fault = { json(body) }
            fails("invalid") { client.children(s, s) }
        }
        server.fault = { HttpAnswer(200, mapOf("Content-Type" to listOf("text/html")), "{}".toByteArray()) }
        fails("invalid") { client.children(s, s) }
        server.fault = { HttpAnswer(302, mapOf("Location" to listOf("https://elsewhere.example/"))) }
        fails("network") { client.children(s, s) }
        server.fault = null
        for (id in listOf("", "..", "a/b", "$s!..", "x")) fails("invalid") { client.children(s, id) }
    }
    @Test fun readingIsRepeatedAChangeIsNot() {
        var left = 2
        server.fault = { if (left-- > 0) FixtureDrive.offline() else null }
        assertTrue(client.children(s, s).isEmpty())
        server.fault = { if (it.method == "MKCOL") FixtureDrive.offline() else null }
        fails("uncertain") { client.createFolder(s, s, "New") }
        assertEquals(1, server.calls.count { it.startsWith("MKCOL") })
    }
    @Test fun aNewTokenIsUsedOnceAfterARefusal() {
        server.access = "access.other"
        assertTrue(client.children(s, s).isEmpty())
        assertEquals(1, server.renewals)
        server.fault = { if (it.url.path.startsWith("/graph")) HttpAnswer(401, emptyMap()) else null }
        fails("session") { client.children(s, s) }
        assertTrue(server.renewals <= 3)
    }
    @Test fun createsRenamesAndMovesWithoutReplacing() {
        val made = client.createFolder(s, s, "Re\u0301sume\u0301")
        assertEquals("R\u00e9sum\u00e9", made.name)
        fails("conflict") { client.createFolder(s, s, "R\u00c9SUM\u00c9") }
        server.add("a.txt", data = bytes(3)); server.add("b.txt")
        client.place(get("a.txt"), s, "c.txt"); assertEquals(setOf("R\u00e9sum\u00e9", "c.txt", "b.txt"), names().toSet())
        fails("conflict") { client.place(get("c.txt"), s, "B.txt") }
        client.place(get("c.txt"), made.id); assertEquals(listOf("c.txt"), names(made.id))
        for (bad in listOf("", " a", "a/b", "a.", "..", "CON", "nul.txt", "a:b", "a\u202eb", "x".repeat(256))) fails("invalid") { client.createFolder(s, s, bad) }
        // Somebody else was faster, after the look and before the change.
        server.fault = { if (it.method == "MOVE") { server.fault = null; server.add("late.txt") }; null }
        fails("conflict") { client.place(get("b.txt"), s, "late.txt") }
        assertTrue("b.txt" in names())
    }
    @Test fun rightsAreReadAndEnded() {
        val house = server.add("House", folder = true); val plan = server.add("Plan.pdf", house.id, data = bytes(4)); server.share(house, "robin", "Robin Lane", true, 1_764_662_400_000); server.share(plan, "sam", "Sam Patel")
        val (r) = client.rights(s, house.id); assertEquals(listOf("edit", "person", "robin", "Robin Lane", 1_764_662_400_000), listOf(r.role, r.kind, r.id, r.name, r.created))
        assertEquals("view", client.rights(s, plan.id).single().role); assertTrue(client.rights(s, server.add("alone").id).isEmpty())
        server.lost = { if (it.method == "DELETE") FixtureDrive.offline() }
        client.revoke(s, house.id, r.permission); assertTrue(client.rights(s, house.id).isEmpty()); server.lost = null
        client.revoke(s, house.id, r.permission)
        server.fault = { if (it.method == "DELETE") HttpAnswer(403, emptyMap()) else null }
        fails("denied") { client.revoke(s, plan.id, client.rights(s, plan.id).single().permission) }; assertEquals(1, client.rights(s, plan.id).size)
        server.fault = { if (it.method == "DELETE") FixtureDrive.offline() else null }
        fails("uncertain") { client.revoke(s, plan.id, client.rights(s, plan.id).single().permission) }
        for (body in listOf("""{"value":[{"id":"a b","roles":[]}]}""", """{"value":[{"id":"a","roles":[]}]}""", """{"value":{}}""")) { server.fault = { json(body) }; fails("invalid") { client.rights(s, plan.id) } }
        server.fault = { json("""{"value":[{"id":"a","link":{}},{"id":"b","roles":["x"],"grantedToV2":{"group":{"id":"g","displayName":"Fam\u202eily"}}}]}""") }
        assertEquals(listOf("link" to "Link", "group" to "Family"), client.rights(s, plan.id).map { it.kind to it.name })
        server.fault = null; for (id in listOf("storage\$other!x", "..")) fails("invalid") { client.rights(s, id) }
    }
    @Test fun looksAndPinsAreKeptOnTheServer() {
        val house = server.add("House", folder = true); val room = server.add("Room", house.id, true); server.add("a.txt", data = bytes(3)); server.kept["${house.id} look"] = "green home"; server.kept["${room.id} look"] = "nonsense"
        assertEquals(FolderLook("green", "home"), client.looks(s, s)[house.id]); assertEquals(FolderLook.NONE, client.looks(s, s)[get("a.txt").id]); assertEquals(FolderLook.NONE, client.look(room.id))
        client.setLook(get("House"), FolderLook("red", "car")); assertEquals("red car", server.kept["${house.id} look"]); client.setLook(get("House"), FolderLook.NONE); assertNull(server.kept["${house.id} look"])
        fails("invalid") { client.setLook(get("a.txt"), FolderLook("red")) }; fails("invalid") { client.setLook(get("House"), FolderLook("red", "<x>")) }
        // The answer gets lost: what is there now decides. Nothing arrived: it is said.
        server.lost = { if (it.method == "PROPPATCH") FixtureDrive.offline() }; client.setLook(get("House"), FolderLook("blue")); server.lost = null
        server.fault = { if (it.method == "PROPPATCH") FixtureDrive.offline() else null }; fails("uncertain") { client.setLook(get("House"), FolderLook("gold")) }
        server.fault = { if (it.method == "PROPPATCH") HttpAnswer(403, emptyMap()) else null }; fails("denied") { client.setLook(get("House"), FolderLook("gold")) }; server.fault = null; assertEquals(FolderLook("blue"), client.look(house.id))
        assertTrue(client.pins(s).isEmpty()); client.setPins(s, listOf(room.id, house.id, room.id)); assertEquals(listOf(room.id, house.id), client.pins(s)); client.setPins(s, emptyList()); assertTrue(client.pins(s).isEmpty())
        server.kept["$s pins"] = "${house.id} ../x a%b ${house.id}"; assertEquals(listOf(house.id), client.pins(s)); fails("invalid") { client.setPins(s, listOf("a b")) }; fails("invalid") { client.setPins(s, List(25) { "$s!n$it" }) }
    }
    @Test fun oneItemIsFoundWhereverItIs() {
        val house = server.add("House", folder = true); val room = server.add("Room", house.id, true); val plan = server.add("Plan.pdf", room.id, data = bytes(4))
        assertEquals(listOf("House", "Room"), client.one(plan.id)!!.path); assertEquals("Plan.pdf", client.one(plan.id)!!.name); assertEquals(emptyList<String>(), client.one(house.id)!!.path)
        assertNull(client.one("$s!gone")); assertNull(client.one("$s!top")); fails("invalid") { client.one("x") }; assertEquals(90, client.trashDays())
    }
    @Test fun peopleAreFoundAndGetARight() {
        server.add("Plan.pdf", data = bytes(4)); server.add("House", folder = true); val plan = get("Plan.pdf")
        assertEquals(listOf("Ada Berg", "Adam Costa"), client.findPeople(" ada ").map { it.name }); assertTrue(client.findPeople("Alex").isEmpty())
        val before = server.calls.size; for (t in listOf("", "ab", " a\" ")) fails("invalid") { client.findPeople(t) }; assertEquals(before, server.calls.size)
        client.grant(plan, "ada", false); assertEquals("view", client.rights(s, plan.id).single().role); fails("conflict") { client.grant(plan, "ada", true) }
        client.grant(get("House"), "robin", true); assertEquals("edit", client.rights(s, get("House").id).single().role)
        // The answer gets lost: the list decides. Nothing arrived: it is said, and not tried again by itself.
        server.lost = { if (it.method == "POST") FixtureDrive.offline() }; client.grant(plan, "sam", true); server.lost = null; assertEquals(2, client.rights(s, plan.id).size)
        server.fault = { if (it.method == "POST") FixtureDrive.offline() else null }; fails("uncertain") { client.grant(plan, "robin", false) }; server.fault = { if (it.method == "POST") HttpAnswer(403, emptyMap()) else null }; fails("denied") { client.grant(plan, "robin", false) }
        server.fault = null; assertEquals(2, client.rights(s, plan.id).size)
    }
    @Test fun theWayToAnItemEndsAtItsSpace() {
        val house = server.add("House", folder = true); val room = server.add("Room", house.id, true); val plan = server.add("Plan.pdf", room.id)
        assertEquals(listOf("House", "Room"), client.wayTo(s, plan.id).map { it.name }); assertTrue(client.wayTo(s, house.id).isEmpty())
        for (parent in listOf(room.id, plan.id, "storage\$other!x", "")) {
            server.fault = { if (it.url.path.endsWith("/items/${room.id}")) json("""{"id":"${room.id}","name":"Room","folder":{},"parentReference":{"id":"$parent"}}""") else null }
            fails("invalid") { client.wayTo(s, plan.id) }
        }
    }
    @Test fun earlierVersionsAreCounted() {
        val a = server.add("a.txt", data = bytes(3)); assertTrue(client.earlier(get("a.txt"))!!.isEmpty()); server.versions[a.id] = mutableListOf(1_764_000_000_000 to 5, 1_764_662_400_000 to 7)
        val list = client.earlier(get("a.txt"))!!; assertEquals(listOf(1_764_662_400_000 to 7L, 1_764_000_000_000 to 5L), list.map { it.saved to it.size }); assertEquals(90, client.versionDays())
        // A copy of one of them, and one brought back: the present content is kept.
        val out = ByteArrayOutputStream(); client.download(get("a.txt").copy(size = 7, version = list[0].key), out); assertEquals(7, out.size())
        server.lost = { if (it.method == "COPY") FixtureDrive.offline() }; client.restoreVersion(get("a.txt"), list[0]); server.lost = null
        assertEquals(7L, get("a.txt").size); assertEquals(setOf(3L, 5L), client.earlier(get("a.txt"))!!.map { it.size }.toSet()); fails("denied") { client.restoreVersion(get("a.txt"), list[0]) }
        assertEquals("Plan (2025-12-02 08.00).pdf", versionName("Plan.pdf", 1_764_662_400_000, java.time.ZoneOffset.UTC)); assertEquals(".x (2025-12-02 08.00)", versionName(".x", 1_764_662_400_000, java.time.ZoneOffset.UTC))
        server.fault = { if (it.method == "PROPFIND") HttpAnswer(403, emptyMap()) else null }; assertNull(client.earlier(get("a.txt")))
        server.fault = { if (it.method == "PROPFIND") HttpAnswer(207, emptyMap(), """<d:multistatus xmlns:d="DAV:"><d:response><d:href>/dav/meta/other/v/1</d:href></d:response></d:multistatus>""".toByteArray()) else null }
        fails("invalid") { client.earlier(get("a.txt")) }
    }
    @Test fun aLostAnswerIsResolvedByLooking() {
        server.lost = { if (it.method == "MKCOL") FixtureDrive.offline() }
        assertEquals("New", client.createFolder(s, s, "New").name)
        server.lost = { if (it.method == "DELETE") FixtureDrive.offline() }
        client.remove(get("New"), s); assertTrue(names().isEmpty())
    }
    @Test fun trashGoesBackAndForthAndAway() {
        val folder = server.add("Trip & more <1>", folder = true); server.add("in.txt", folder.id, data = bytes(9))
        client.remove(client.children(s, folder.id).single(), folder.id); client.remove(get(folder.name), s)
        val list = client.trash(s)
        assertEquals(setOf("in.txt", folder.name), list.map { it.name }.toSet())
        val file = list.single { !it.folder }; assertEquals(listOf(folder.name), file.parents); assertEquals(9L, file.size)
        assertTrue(fails("conflict") { client.restore(s, file) }.message!!.contains(folder.name))
        client.restore(s, list.single { it.folder }); client.restore(s, file)
        assertEquals(listOf("in.txt"), names(folder.id)); assertTrue(client.trash(s).isEmpty())
        client.remove(get(folder.name), s); client.purge(s, client.trash(s).single()); assertTrue(server.trash.isEmpty())
        client.purge(s, list.first())
        for (path in listOf("/elsewhere/k1", "/dav/spaces/trash-bin/$s/../k1")) {
            server.fault = { HttpAnswer(207, emptyMap(), """<d:multistatus xmlns:d="DAV:"><d:response><d:href>$path</d:href></d:response></d:multistatus>""".toByteArray()) }
            fails("invalid") { client.trash(s) }
        }
        server.fault = { HttpAnswer(207, emptyMap(), """<!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><d:multistatus xmlns:d="DAV:">&e;</d:multistatus>""".toByteArray()) }
        fails("invalid") { client.trash(s) }
    }
    @Test fun downloadGoesOnWhereItStopped() {
        val data = bytes(500_000); server.add("film.mp4", data = data)
        val item = get("film.mp4"); var cuts = 0
        server.lost = { if (it.stream != null && cuts++ in listOf(2, 5)) FixtureDrive.offline() }
        val out = ByteArrayOutputStream(); val told = mutableListOf<Progress>()
        client.download(item, out) { told += it }
        assertArrayEquals(data, out.toByteArray()); assertEquals(2, told.count { it.waiting }); assertEquals(data.size.toLong(), told.last().done)
        assertEquals(listOf(1000L, 1000L), waited)
    }
    @Test fun downloadIsRefusedIfTheFileChangesOrIsDamaged() {
        val node = server.add("a.bin", data = bytes(200_000)); val item = get("a.bin")
        server.lost = { if (it.stream != null) { node.modified++; server.lost = null; FixtureDrive.offline() } }
        fails("stale") { client.download(item, ByteArrayOutputStream()) }
        server.fault = { if (it.method == "PROPFIND") HttpAnswer(207, emptyMap(), """<d:multistatus xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns"><d:response><d:href>x</d:href><d:propstat><d:prop><oc:fileid>${item.id}</oc:fileid><oc:checksums><oc:checksum>ADLER32:00000001</oc:checksum></oc:checksums></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response></d:multistatus>""".toByteArray()) else null }
        fails("integrity") { client.download(item, ByteArrayOutputStream()) }
        server.fault = null
        fails("storage") { client.download(item, object : java.io.OutputStream() { override fun write(b: Int) = throw IOException("full") }) }
        fails("stale") { client.download(item.copy(size = 199_999), ByteArrayOutputStream()) }
        server.add("empty"); client.download(get("empty"), ByteArrayOutputStream())
    }
    @Test fun aLongOutageEndsTheTransfer() {
        server.add("a.bin", data = bytes(10)); val item = get("a.bin")
        server.fault = { if (it.stream != null) FixtureDrive.offline() else null }
        fails("network") { client.download(item, ByteArrayOutputStream()) }
        assertEquals(WAITS.map { it * 1000L }, waited.filter { it >= 1000 })
    }
    @Test fun uploadsInPiecesAndComparesWhatIsStored() {
        val data = bytes(9 * 1024 * 1024 + 3); val opened = mutableListOf<Long>(); val told = mutableListOf<Progress>()
        val done = client.upload(s, s, "Bericht.pdf", data.size.toLong(), { opened += it; data.inputStream().apply { skip(it) } }) { told += it }
        assertEquals("Bericht.pdf", done.name); assertArrayEquals(data, server.nodes[done.id]!!.data)
        assertEquals(listOf(0L), opened); assertEquals(data.size.toLong(), told.last().done)
        fails("conflict") { client.upload(s, s, "bericht.PDF", 3, { bytes(3).inputStream() }) }
        fails("invalid") { client.upload(s, s, "empty", 0, { bytes(0).inputStream() }) }
        fails("changed") { client.upload(s, s, "short", 5, { bytes(3).inputStream() }) }
        fails("invalid") { client.upload(s, s, "a/b", 3, { bytes(3).inputStream() }) }
    }
    @Test fun uploadSurvivesLostRequestsAndAnswers() {
        val data = bytes(5 * 1024 * 1024 + 1); var patches = 0; var posts = 0
        // The start got lost, one piece never arrived, and the answer to another one and to the last one.
        server.lost = { a -> if (a.url.path.endsWith("createUploadSession") && posts++ == 0) FixtureDrive.offline(); if (a.method == "PATCH" && patches++ in listOf(1, 2)) FixtureDrive.offline() }
        var cut = true
        server.fault = { a -> if (a.method == "PATCH" && cut) { cut = false; FixtureDrive.offline() }; null }
        val done = client.upload(s, s, "a.bin", data.size.toLong(), { data.inputStream().apply { skip(it) } })
        assertArrayEquals(data, server.nodes[done.id]!!.data); assertEquals(1, names().size)
    }
    @Test fun uploadStopsAtOddAnswers() {
        val send = { client.upload(s, s, "a.bin", 3, { bytes(3).inputStream() }) }
        for (url in listOf("https://elsewhere.example/data/a.b.c", "/data/a.b.c?x", "/elsewhere", "/data/a.b")) {
            server.fault = { if (it.method == "POST") json("""{"uploadUrl":"$url","protocol":"tus","uploadLength":3}""") else null }
            fails("invalid") { send() }
        }
        assertTrue(server.calls.none { it.startsWith("PATCH") })
        server.fault = { if (it.method == "PATCH") HttpAnswer(204, mapOf("Upload-Offset" to listOf("3"), "OC-FileId" to listOf("storage\$other!x"))) else null }
        fails("invalid") { send() }
        server.fault = { if (it.method == "POST") HttpAnswer(507, emptyMap()) else null }
        fails("denied") { send() }
        server.fault = null; server.lost = { if (it.method == "PATCH") server.nodes.values.last().data = bytes(4).drop(1).toByteArray() }
        fails("integrity") { send() }
    }
    @Test fun recentStarredSearchAndPaths() {
        val folder = server.add("Trip", folder = true); val deep = server.add("Italy", folder.id, true)
        server.add("old.txt", data = bytes(1), modified = 1000); server.add("Beach.jpg", deep.id, data = bytes(2), modified = 9000)
        val spaces = client.spaces(); val recent = client.recent(spaces)
        assertEquals(listOf("Beach.jpg", "old.txt"), recent.map { it.name }); assertEquals(listOf("Trip", "Italy"), recent.first().path)
        client.star(recent.first(), true); assertEquals(listOf("Beach.jpg"), client.starred(spaces).map { it.name })
        client.star(recent.first(), false); assertTrue(client.starred(spaces).isEmpty())
        assertEquals(deep.id, client.findPath(spaces.single(), listOf("Trip", "Italy")).last().id)
        fails("stale") { client.findPath(spaces.single(), listOf("Trip", "France")) }
        val (hits, limited) = client.search(s, s, "beach"); assertEquals(listOf("Trip", "Italy"), hits.single().path); assertFalse(limited)
        assertTrue(client.recent(emptyList()).isEmpty())
    }
    @Test fun sharedFoldersKeepTheirRight() {
        val ours = server.add("Our house", server.other, true); server.add("Holiday", server.other, true); server.add("plan.txt", ours.id, data = bytes(3))
        val list = client.received()
        assertEquals(mapOf("Our house" to true, "Holiday" to false), list.associate { it.first.name to it.second.edit })
        val (item, space) = list.first { it.first.name == "Our house" }
        assertEquals("Anna Example", item.by); assertTrue(space.received); assertEquals(item.id, space.root)
        assertEquals(listOf("plan.txt"), client.children(space.id, space.root).map { it.name })
    }
    @Test fun picturesAreOptional() {
        server.add("a.jpg", data = bytes(9)); server.add("b.txt", data = bytes(9))
        assertArrayEquals(bytes(9), client.picture(get("a.jpg"), 128)); assertNull(client.picture(get("b.txt"), 128))
    }
    @Test fun serverAddresses() {
        for ((typed, want) in listOf("drive.example.org" to "https://drive.example.org", " https://Drive.example.org/ " to "https://drive.example.org", "drive.example.org:8443" to "https://drive.example.org:8443", "https://drive.example.org:443" to "https://drive.example.org"))
            assertEquals(want, serverOrigin(typed).toString())
        for (typed in listOf("", "http://drive.example.org", "https://drive.example.org/path", "https://a:b@drive.example.org", "drive.example.org?x", "drive.example.org:0", "drive example", "ftp://x", "https://", "drive.example.org."))
            fails("invalid") { serverOrigin(typed) }
    }
    @Test fun onlyHttps() { fails("invalid") { OkHttp().send(HttpAsk("GET", URI("http://127.0.0.1/"))) } }
}
