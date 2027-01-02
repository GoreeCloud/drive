// SPDX-License-Identifier: Apache-2.0
package com.goreecloud.drive

import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.net.URI
import java.util.Random
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import okhttp3.FormBody
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Test

/**
 * The client against the real server software and its test provider, with made-up people.
 * It is skipped unless DRIVE_REHEARSAL names the address of the rehearsal in deploy/backend.
 */
class RealServerTest {
    private val address = System.getenv("DRIVE_REHEARSAL").orEmpty()
    /** Breaks the connection before or after a request, as a phone network does. */
    private class Shaky(private val real: Http) : Http {
        var before: (HttpAsk) -> Boolean = { false }; var after: (HttpAsk) -> Boolean = { false }; var broken = 0
        override fun send(ask: HttpAsk): HttpAnswer {
            if (before(ask)) { broken++; throw IOException("broken before") }
            return real.send(ask).also { if (after(ask)) { broken++; throw IOException("broken after") } }
        }
    }
    private val http = Shaky(OkHttp())
    private val browser = OkHttpClient.Builder().followRedirects(false).readTimeout(30, TimeUnit.SECONDS).build()
    private fun person(name: String): Pair<DriveClient, Tokens> {
        val signIn = SignIn(http); val provider = signIn.discover(URI(address)); val (url, pending) = signIn.begin(provider)
        assertTrue("roles" in provider.scopes || "openid" in provider.scopes)
        val answer = browser.newCall(Request.Builder().url(url.replace("/authorize?", "/login?")).post(FormBody.Builder().add("user", name).build()).build()).execute().use { it.header("Location")!! }
        val tokens = Tokens(signIn, provider, signIn.complete(provider, pending, answer), {})
        return DriveClient(URI(address), http, tokens) { Thread.sleep(minOf(it, 300)) } to tokens
    }
    private fun fails(code: String, action: () -> Unit) = assertThrows(DriveFailure::class.java) { action() }.also { assertEquals(it.message, code, it.code) }
    private fun raw(tokens: Tokens, method: String, path: String, body: String? = null) =
        http.send(HttpAsk(method, URI(address + path), mapOf("Authorization" to "Bearer ${tokens.current()}", "Content-Type" to "application/json"), body?.toByteArray()))

    /** Much at once must end as it does one by one: everything asked for is gone, nothing else. */
    @Test fun aFullTrashIsEmptied() {
        assumeTrue(address.isNotEmpty())
        val (alice, _) = person("alice"); val home = alice.spaces().single { it.personal }; val s = home.id
        val top = alice.createFolder(s, home.root, "Much ${System.nanoTime()}")
        repeat(90) { n -> val made = alice.createFolder(s, top.id, "f$n"); if (n % 10 == 0) alice.createFolder(s, made.id, "inner"); alice.remove(made, top.id) }
        val mine = alice.trash(s).filter { it.parents == listOf(top.name) }.sortedBy { it.name.drop(1).toInt() }; assertEquals(90, mine.size)
        fun took(action: () -> Unit): Long { val from = System.nanoTime(); action(); return (System.nanoTime() - from) / 1_000_000 }
        val slow = took { mine.take(40).forEach { alice.purge(s, it) } }
        val gone = mutableSetOf<String>()
        val quick = took { runBlocking { assertNull(forMany(mine.subList(40, 80), { e -> withContext(Dispatchers.IO) { alice.purge(s, e) } }) { gone += it.key }) } }
        println("40 things one by one: $slow ms, several at once: $quick ms")
        assertEquals(mine.subList(40, 80).map { it.key }.toSet(), gone)
        assertEquals(mine.drop(80).map { it.key }.toSet(), alice.trash(s).filter { it.parents == listOf(top.name) }.map { it.key }.toSet())
        alice.restore(s, mine.last()); assertEquals(listOf(mine.last().name), alice.children(s, top.id).map { it.name })
        alice.remove(top, home.root)
    }

    /** What the pages Media and "several at once" need from the server. */
    @Test fun mediaAndSeveralAtOnce() {
        assumeTrue(address.isNotEmpty())
        val (alice, _) = person("alice"); val (bob, _) = person("bob"); val spaces = alice.spaces(); val home = spaces.single { it.personal }; val s = home.id
        val top = alice.createFolder(s, home.root, "Media ${System.nanoTime()}"); val other = alice.createFolder(s, top.id, "Other")
        fun put(name: String, to: String = top.id) = ByteArray(700) { (it % 90 + 33).toByte() }.let { data -> alice.upload(s, to, name, data.size.toLong(), { from -> ByteArrayInputStream(data).also { it.skip(from) } }) }
        val made = listOf("one.jpg", "two.png", "clip.mp4", "song.mp3", "words.txt", "three.JPG").map { put(it) }
        var now = alice.media(spaces); for (n in 1..40) { if (now.seen.count { it.path == listOf(top.name) } == 4 && now.audio.any { it.path == listOf(top.name) }) break; Thread.sleep(500); now = alice.media(spaces) }
        assertEquals(setOf("one.jpg", "two.png", "clip.mp4", "three.JPG"), now.seen.filter { it.path == listOf(top.name) }.map { it.name }.toSet()); assertEquals(listOf("song.mp3"), now.audio.filter { it.path == listOf(top.name) }.map { it.name })
        assertEquals(4, now.albums.single { it.name == top.name }.items.size); assertTrue(bob.media(bob.spaces()).seen.none { it.path == listOf(top.name) })
        runBlocking {
            val moved = mutableSetOf<String>(); assertNull(forMany(made.take(4), { withContext(Dispatchers.IO) { alice.moveOne(it, other.id) } }) { moved += it.id }); assertEquals(made.take(4).map { it.id }.toSet(), moved)
            assertEquals(made.take(4).map { it.name }.toSet(), alice.children(s, other.id).map { it.name }.toSet())
            // A name that is taken stops it, and nothing is replaced.
            val same = put("one.jpg"); assertEquals("conflict", forMany(listOf(same), { withContext(Dispatchers.IO) { alice.moveOne(it, other.id) } }) {}!!.code); assertTrue(alice.children(s, top.id).any { it.id == same.id })
            assertNull(forMany(alice.children(s, other.id), { withContext(Dispatchers.IO) { alice.removeOne(it) } }) {}); assertEquals(0, alice.children(s, other.id).size)
            assertEquals("denied", forMany(listOf(same), { withContext(Dispatchers.IO) { bob.removeOne(it) } }) {}!!.code)
        }
        alice.remove(top, home.root)
    }

    /** Files that are kept on the phone: everything arrives, only changes are read again, and a right that was taken away takes the copies along. */
    @Test fun filesKeptOnThePhone() {
        assumeTrue(address.isNotEmpty())
        val (alice, _) = person("alice"); val (bob, _) = person("bob"); val home = alice.spaces().single { it.personal }; val s = home.id
        val top = alice.createFolder(s, home.root, "Kept ${System.nanoTime()}"); val inner = alice.createFolder(s, top.id, "Inner"); val deep = alice.createFolder(s, inner.id, "Deep")
        fun put(to: String, name: String, size: Int) = ByteArray(size).also { Random(size.toLong()).nextBytes(it) }.let { data -> alice.upload(s, to, name, data.size.toLong(), { from -> ByteArrayInputStream(data).also { it.skip(from) } }) to data }
        val (one, oneData) = put(top.id, "one.txt", 900); val (two, twoData) = put(deep.id, "two.bin", 3_000_000)
        val folders = mutableListOf<java.io.File>()
        fun keep() = java.io.File.createTempFile("keep", "").let { it.delete(); folders += it; Keep(it) { 10_000_000_000 } }.also { it.load("me") }
        fun run(k: Keep, c: DriveClient): List<String> { val names = mutableListOf<String>(); for (id in k.toCheck(true)) k.check(c, id); k.renew(); while (true) { val i = k.next(Net.Free, true) ?: break; names += i.name; assertTrue(k.fetch(c, i)) }; return names.sorted() }
        val mine = keep(); mine.add(alice.one(top.id)!!, home)
        assertEquals(listOf("one.txt", "two.bin"), run(mine, alice)); assertArrayEquals(twoData, mine.file(two, false)!!.readBytes()); assertEquals(State.Phone, mine.marks(Net.Free, true)[top.id]!!.state)
        // The same file piece by piece, as the player reads it.
        val big = mine.item(two.id)!!; val (tag, start) = alice.piece(big, 0, 262_144, null); assertArrayEquals(twoData.copyOf(262_144), start); assertArrayEquals(twoData.copyOfRange(2_999_000, 3_000_000), alice.piece(big, 2_999_000, 1000, tag).second)
        fails("denied") { bob.piece(big, 0, 10, null) }; fails("stale") { alice.piece(big, 0, 10, "\"another\"") }
        // A change far below is noticed from the top, and nothing else is read or downloaded.
        assertEquals(emptyList<String>(), run(mine, alice)); val (_, moreData) = put(deep.id, "more.bin", 50_000); assertEquals(listOf("more.bin"), run(mine, alice))
        alice.place(two, top.id, "moved.bin"); alice.remove(one, top.id); assertEquals(emptyList<String>(), run(mine, alice)); assertEquals(setOf("moved.bin", "Inner"), mine.children(top.id)!!.map { it.name }.toSet())
        assertArrayEquals(twoData, mine.file(two, false)!!.readBytes()); assertEquals("moved.bin", mine.file(two, false)!!.name); assertNull(mine.file(one, false)); assertEquals(900, oneData.size)
        // Somebody who got it from Alice.
        alice.grant(alice.one(inner.id)!!, alice.findPeople("bob").first().id, false)
        var got = bob.received().find { it.first.id == inner.id }; for (n in 1..20) { if (got != null) break; Thread.sleep(300); got = bob.received().find { it.first.id == inner.id } }
        val theirs = keep(); theirs.add(got!!.first, got.second); assertEquals(listOf("more.bin"), run(theirs, bob)); assertArrayEquals(moreData, theirs.children(deep.id)!!.single().let { theirs.file(it, true)!!.readBytes() })
        alice.revoke(s, inner.id, alice.rights(s, inner.id).single().permission); run(theirs, bob); assertEquals(State.Bad, theirs.marks(Net.Free, true)[inner.id]!!.state); assertTrue(folders[1].resolve("files").walk().none { it.isFile })
        alice.remove(alice.one(top.id)!!, home.root); run(mine, alice); assertEquals(Keep.GONE, mine.marks(Net.Free, true)[top.id]!!.why); folders.forEach { it.deleteRecursively() }
    }

    /** What the viewer shows: a large picture made by the server, not larger than the app takes. */
    @Test fun aLargePictureForTheViewer() {
        assumeTrue(address.isNotEmpty())
        val (alice, _) = person("alice"); val home = alice.spaces().single { it.personal }; val s = home.id; val top = alice.createFolder(s, home.root, "Pictures ${System.nanoTime()}")
        val image = java.awt.image.BufferedImage(4000, 3000, java.awt.image.BufferedImage.TYPE_INT_RGB); val r = Random(7)
        image.createGraphics().run { repeat(900) { color = java.awt.Color(r.nextInt(0xFFFFFF)); fillOval(r.nextInt(4000), r.nextInt(3000), r.nextInt(500), r.nextInt(500)) }; dispose() }
        val data = java.io.ByteArrayOutputStream().also { javax.imageio.ImageIO.write(image, "jpg", it) }.toByteArray()
        val photo = alice.upload(s, top.id, "photo.jpg", data.size.toLong(), { from -> ByteArrayInputStream(data).also { it.skip(from) } })
        for (pixels in listOf(160, 480, 1440)) { val got = alice.picture(photo, pixels)!!; val made = javax.imageio.ImageIO.read(got.inputStream()); println("asked for $pixels: ${made.width} by ${made.height}, ${got.size} bytes"); assertTrue(maxOf(made.width, made.height) in 1..4096) }
        // For looking at it, nothing may be cut off.
        for (pixels in listOf(480, 1440)) { val made = javax.imageio.ImageIO.read(alice.picture(photo, pixels, true)!!.inputStream()); println("whole, asked for $pixels: ${made.width} by ${made.height}"); assertEquals(4.0 / 3, made.width.toDouble() / made.height, .01); assertTrue(made.width >= pixels * 9 / 10) }
        alice.remove(top, home.root)
    }

    @Test fun everydayWorkOfTwoPeople() {
        assumeTrue(address.isNotEmpty())
        val (alice, aliceTokens) = person("alice")
        val home = alice.spaces().single { it.personal }; val s = home.id; val root = home.root
        val top = alice.createFolder(s, root, "Phone test ${System.nanoTime()}")
        fun names(folder: String) = alice.children(s, folder).map { it.name }.toSet()
        // A large file, with the connection breaking before and after parts and at the start.
        val data = ByteArray(23_000_001).also { Random(7).nextBytes(it) }
        var parts = 0; var starts = 0
        http.before = { it.url.path.endsWith("/createUploadSession") && starts++ == 0 || it.method == "PATCH" && parts++ == 1 }
        http.after = { it.method == "PATCH" && parts in setOf(3, 5) }
        val seen = mutableListOf<Progress>()
        val big = alice.upload(s, top.id, "Größe & more #1.bin", data.size.toLong(), { from -> ByteArrayInputStream(data).also { it.skip(from) } }) { seen += it }
        http.before = { false }; http.after = { false }
        assertTrue(http.broken >= 4); assertEquals(data.size.toLong(), big.size); assertTrue(seen.any { it.waiting }); assertEquals(data.size.toLong(), seen.last().done)
        // Download: broken in the middle by the receiver's connection, continued with a range.
        val out = ByteArrayOutputStream(); alice.download(big, out); assertArrayEquals(data, out.toByteArray())
        fails("conflict") { alice.upload(s, top.id, "GRÖSSE & more #1.bin".replace("SS", "ß").lowercase(), 1, { ByteArrayInputStream(byteArrayOf(1)) }) }
        // Names, moves and what is refused.
        val inner = alice.createFolder(s, top.id, "Inner"); fails("conflict") { alice.createFolder(s, top.id, "inner") }
        alice.place(big, top.id, "Renamed + 100 .bin".replace(" .", ".")); val renamed = alice.children(s, top.id).single { it.id == big.id }; assertEquals("Renamed + 100.bin", renamed.name)
        alice.place(renamed, inner.id); assertEquals(setOf("Inner"), names(top.id)); assertEquals(setOf("Renamed + 100.bin"), names(inner.id))
        alice.star(renamed, true); assertTrue(alice.children(s, inner.id).single().starred)
        assertEquals(renamed.id, alice.search(s, top.id, "renamed").first.single().id)
        for (n in 1..30) { if (alice.starred(listOf(home)).any { it.id == renamed.id } && alice.recent(listOf(home)).any { it.id == renamed.id }) break; assertTrue("search index", n < 30); Thread.sleep(500) }
        assertEquals(listOf(top.name, "Inner"), alice.recent(listOf(home)).single { it.id == renamed.id }.path)
        assertEquals(listOf(top.id, inner.id), alice.findPath(home, listOf(top.name, "Inner")).map { it.id })
        alice.star(renamed, false); assertFalse(alice.children(s, inner.id).single().starred)
        // Color and sign of a folder, and the folders on the dashboard. The answer gets lost once; the server knows what is true.
        assertEquals(FolderLook.NONE, alice.looks(s, top.id)[inner.id]); http.after = { it.method == "PROPPATCH" }; alice.setLook(inner, FolderLook("green", "home")); http.after = { false }
        assertEquals(FolderLook("green", "home"), alice.looks(s, top.id)[inner.id]); assertEquals(FolderLook("green", "home"), alice.look(inner.id)); alice.setLook(inner, FolderLook("", "car")); assertEquals(FolderLook("", "car"), alice.look(inner.id))
        assertTrue(top.id in alice.looks(s, root)); val before = alice.pins(s); alice.setPins(s, listOf(inner.id, top.id)); assertEquals(listOf(inner.id, top.id), alice.pins(s)); alice.setPins(s, before); assertEquals(before, alice.pins(s))
        assertEquals(listOf(top.name, "Inner"), alice.one(renamed.id)!!.path); assertEquals(Kind.Folder, alice.one(top.id)!!.kind); assertEquals(emptyList<String>(), alice.one(top.id)!!.path); assertNull(alice.one(s + "!11111111-1111-4111-8111-111111111111")); assertEquals(90, alice.trashDays())
        // A picture that the server makes.
        val image = java.awt.image.BufferedImage(640, 480, java.awt.image.BufferedImage.TYPE_INT_RGB); val png = ByteArrayOutputStream().also { javax.imageio.ImageIO.write(image, "png", it) }.toByteArray()
        val photo = alice.upload(s, top.id, "photo.png", png.size.toLong(), { from -> ByteArrayInputStream(png).also { it.skip(from) } })
        val small = javax.imageio.ImageIO.read(ByteArrayInputStream(alice.picture(photo, 160)!!)); assertTrue(small.width in 1..200)
        assertNull(alice.picture(renamed, 160))
        // Shared to view: seen by the other person, but not changed.
        val (bob, bobTokens) = person("bob"); val bobId = JSONObject(String(raw(bobTokens, "GET", "/graph/v1.0/me").body)).getString("id")
        assertEquals(bobId, alice.findPeople("fixture b").single().id); assertTrue(alice.findPeople("alice").isEmpty())
        alice.grant(top, bobId, false); fails("conflict") { alice.grant(top, bobId, true) }
        val (item, space) = bob.received().single { it.first.name == top.name }; assertTrue(space.received); assertFalse(space.edit); assertFalse(item.by.isNullOrBlank())
        assertEquals(setOf("Inner", "photo.png"), bob.children(space.id, space.root).map { it.name }.toSet())
        // The other person sees the look, but may change neither it nor what is pinned.
        assertEquals(FolderLook("", "car"), bob.looks(space.id, space.root)[inner.id]); val theirs = bob.children(space.id, space.root).single { it.name == "Inner" }
        assertTrue(assertThrows(DriveFailure::class.java) { bob.setLook(theirs, FolderLook("red")) }.code in setOf("denied", "uncertain")); assertEquals(FolderLook("", "car"), alice.look(inner.id))
        assertThrows(DriveFailure::class.java) { bob.setPins(s, listOf(inner.id)) }; assertEquals(before, alice.pins(s)); alice.setLook(inner, FolderLook.NONE); assertEquals(FolderLook.NONE, alice.look(inner.id))
        // Who can open it, on which folder they come in, and since when. The other person learns nothing of this.
        val right = alice.rights(s, top.id).single(); assertEquals(listOf("view", "person", bobId), listOf(right.role, right.kind, right.id)); assertTrue(System.currentTimeMillis() - right.created!! in -60_000..600_000)
        assertTrue(alice.rights(s, photo.id).isEmpty()); assertEquals(listOf(top.id, inner.id), alice.wayTo(s, renamed.id).map { it.id }); assertTrue(alice.wayTo(s, top.id).isEmpty())
        assertTrue(alice.earlier(renamed)!!.isEmpty()); fails("denied") { bob.revoke(s, top.id, right.permission) }; assertEquals(1, alice.rights(s, top.id).size)
        val copy = ByteArrayOutputStream(); bob.download(bob.children(space.id, space.root).single { it.name == "photo.png" }, copy); assertArrayEquals(png, copy.toByteArray())
        fails("denied") { bob.createFolder(space.id, space.root, "Not allowed") }; fails("denied") { bob.remove(bob.children(space.id, space.root).first { it.name == "photo.png" }, space.root) }
        fails("denied") { bob.upload(space.id, space.root, "no.txt", 1, { ByteArrayInputStream(byteArrayOf(1)) }) }; fails("denied") { bob.children(s, root) }
        assertFalse(bob.spaces().any { it.id == s })
        // Earlier versions: a new content is written, the old one saved as a copy and brought back.
        val words = alice.upload(s, top.id, "words.txt", 5, { from -> ByteArrayInputStream("first".toByteArray()).also { it.skip(from) } }); Thread.sleep(1100)
        assertTrue(raw(aliceTokens, "PUT", "/dav/spaces/${words.id}".replace("$", "%24").replace("!", "%21"), "second text").status in listOf(200, 201, 204))
        var now = words; for (n in 1..30) { now = alice.children(s, top.id).single { it.id == words.id }; if (now.size == 11L) break; assertTrue("new content", n < 30); Thread.sleep(300) }
        val old = alice.earlier(now)!!.single(); assertEquals(5L, old.size); val saved = ByteArrayOutputStream(); alice.download(now.copy(size = old.size, version = old.key), saved); assertEquals("first", saved.toString())
        fails("denied") { bob.restoreVersion(now, old) }; http.after = { it.method == "COPY" }; alice.restoreVersion(now, old); http.after = { false }
        val back = alice.children(s, top.id).single { it.id == words.id }; val content = ByteArrayOutputStream(); alice.download(back, content); assertEquals("first", content.toString()); assertEquals(11L, alice.earlier(back)!!.single().size)
        // The trash, also when the answer to the deletion is lost.
        http.after = { it.method == "DELETE" }; alice.remove(photo, top.id); http.after = { false }
        val gone = alice.trash(s).single { it.name == "photo.png" && it.parents == listOf(top.name) }; assertEquals(png.size.toLong(), gone.size); alice.restore(s, gone); assertTrue("photo.png" in names(top.id))
        alice.remove(alice.children(s, top.id).single { it.name == "photo.png" }, top.id); val again = alice.trash(s).single { it.name == "photo.png" && it.parents == listOf(top.name) }
        alice.purge(s, again); alice.purge(s, again); assertTrue(alice.trash(s).none { it.key == again.key })
        // The session of the test provider lasts 20 seconds and is renewed on the way.
        val first = aliceTokens.current(); Thread.sleep(21_000); assertTrue("Inner" in names(top.id)); assertNotEquals(first, aliceTokens.current())
        alice.remove(top, root); assertTrue(top.name !in names(root))
        // After signing out the renewal is worthless.
        val signIn = SignIn(http); val provider = signIn.discover(URI(address)); var last: Account? = null
        assertTrue(bobTokens.revoke {}); fails("session") { bob.spaces() }
        val session = Tokens(signIn, provider, person("bob").second.let { t -> t.current(); t.held()!! }, { last = it }); assertTrue(session.revoke {}); assertNull(last)
        fails("session") { signIn.renew(provider, session.held()!!) }
    }
    @Test fun cancelledSignIn() {
        assumeTrue(address.isNotEmpty())
        val e = assertThrows(DriveFailure::class.java) { person("") }; assertEquals("refused", e.code)
    }
    /**
     * The same with a provider that needs a real browser, such as GoreeCloud Identity with a passkey.
     * Another program opens the address in "ask-N", puts the answer into "answer-N", and does
     * what the notes "did-N" wait for.
     */
    @Test fun signedInWithARealBrowser() {
        val folder = java.io.File(System.getenv("DRIVE_REHEARSAL_BROWSER").orEmpty()); assumeTrue(address.isNotEmpty() && folder.path.isNotEmpty())
        fun wait(name: String): String { val file = java.io.File(folder, name); for (n in 1..900) { if (file.exists()) return file.readText().trim(); Thread.sleep(200) }; throw AssertionError("nobody wrote $name") }
        fun tell(name: String, text: String) { java.io.File(folder, "$name.new").apply { writeText(text) }.renameTo(java.io.File(folder, name)) }
        val signIn = SignIn(http); val provider = signIn.discover(URI(address)); val kept = mutableListOf<Account>()
        fun signedIn(n: Int): Triple<DriveClient, Tokens, Account> {
            val (url, pending) = signIn.begin(provider); tell("ask-$n", url)
            val account = signIn.complete(provider, pending, wait("answer-$n")); val tokens = Tokens(signIn, provider, account, { kept += it })
            return Triple(DriveClient(URI(address), http, tokens) { Thread.sleep(minOf(it, 300)) }, tokens, account)
        }
        assertTrue("offline_access" in provider.scopes && provider.revoke != null)
        val (client, _, account) = signedIn(1); assertEquals("Alex Made-Up", account.name)
        val home = client.spaces().single { it.personal }
        assertTrue(client.children(home.id, home.root).any { it.name == "From the page" })
        val mine = client.createFolder(home.id, home.root, "From the phone"); val data = ByteArray(3_000_000).also { Random(3).nextBytes(it) }
        val file = client.upload(home.id, mine.id, "a.bin", data.size.toLong(), { from -> ByteArrayInputStream(data).also { it.skip(from) } })
        val out = ByteArrayOutputStream(); client.download(file, out); assertArrayEquals(data, out.toByteArray())
        // As after a restart of the app: only the renewal is left. The page may have signed out meanwhile.
        fun restarted(a: Account) = Tokens(signIn, null, a.copy(access = "", renewAt = 0, expiresAt = 0), { kept += it })
        tell("did-1", "a file from the phone"); wait("go-1")
        val later = restarted(account); assertTrue(DriveClient(URI(address), http, later).spaces().isNotEmpty()); assertNotNull(kept.last().refresh)
        // Without permission the phone stops, whatever it still holds.
        tell("did-2", "stayed signed in"); wait("go-2")
        val refused = assertThrows(DriveFailure::class.java) { DriveClient(URI(address), http, restarted(kept.last())).spaces() }
        tell("did-3", refused.code); wait("go-3")
        val (again, tokens, last) = signedIn(2); assertTrue(again.children(home.id, home.root).any { it.name == "From the phone" })
        assertTrue(tokens.revoke {}); fails("session") { restarted(last).current() }; tell("did-4", "signed out")
    }
}
