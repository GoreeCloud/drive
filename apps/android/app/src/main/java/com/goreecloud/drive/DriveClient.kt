// SPDX-License-Identifier: Apache-2.0
package com.goreecloud.drive

import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.URI
import java.net.URLDecoder
import java.net.URLEncoder
import java.text.Normalizer
import java.time.OffsetDateTime
import java.util.Locale
import java.util.zip.Adler32
import javax.xml.parsers.DocumentBuilderFactory
import org.json.JSONArray
import org.json.JSONObject
import org.w3c.dom.Element

internal const val MAX_FILE = 2L * 1024 * 1024 * 1024
private const val MAX_ITEMS = 5000
private const val MAX_PICTURE = 2 * 1024 * 1024
private const val TUS = "1.0.0"
private const val EDIT_FOLDER = "fb6c3e19-e378-47e5-b277-9732f9de6e21"
private const val EDIT_FILE = "2d00ce52-1fc2-4dbc-8b95-a73b73395f5a"
private val EDIT = setOf(EDIT_FOLDER, EDIT_FILE)
private val SAVED = Regex("([0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2})(\\.[0-9]{1,9})?Z(\\.[0-9]{1,6})?")
private const val VIEW = "b1e2218d-eef8-4d4c-b82d-0f1a1b48f3b5"
private val PERMISSION = Regex("[A-Za-z0-9_.\$!@:+-]{1,512}")
private val PAGE = Regex("""\?gc-page-size=200&gc-page-token=([1-9][0-9]{0,3})\.([0-9a-f]{64})""")
private val UPLOAD_PATH = Regex("""/data/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+""")
private const val MEDIA = 500
private val PART = Regex("[A-Za-z0-9_.@+\\-]{1,256}")
/** Pauses before an interrupted transfer goes on by itself, in seconds. Progress starts them again. */
internal val WAITS = listOf(1, 2, 4, 8, 15, 30, 30, 60, 60, 60, 60, 60)

/** received: the space of somebody else; only what was shared can be opened. edit: this person may change things in it. */
internal data class Space(val id: String, val name: String, val root: String, val personal: Boolean = false,
    val received: Boolean = false, val edit: Boolean = true, val used: Long? = null, val total: Long? = null)
internal enum class Kind { Folder, File, Other }
/** path: names of the folders it is in, if it comes from a list that is not a folder. by: who shares it. version: an earlier content, not the present one. tag: changes with the content, for a folder with anything in it. */
internal data class Item(val id: String, val space: String, val name: String, val kind: Kind, val size: Long? = null,
    val modified: Long? = null, val starred: Boolean = false, val path: List<String>? = null, val by: String? = null, val version: String? = null, val tag: String? = null)
/** An earlier content of a file, kept since "saved". */
internal data class Version(val key: String, val saved: Long, val size: Long)
internal data class Person(val id: String, val name: String)
internal data class Trashed(val key: String, val name: String, val folder: Boolean, val parents: List<String>, val deleted: Long, val size: Long?)
internal data class Progress(val done: Long, val total: Long, val waiting: Boolean = false)

private fun bad(): Nothing = fail("invalid", "The server did not answer as expected.")
private fun enc(value: String): String = URLEncoder.encode(value, "UTF-8").replace("+", "%20")
internal fun nameKey(value: String): String = Normalizer.normalize(value, Normalizer.Form.NFC).lowercase(Locale.ROOT)
/** The identity of a space, or of an item in it: storage$space or storage$space!item. */
private fun identity(value: String?, space: String? = null): String {
    val parts = value?.split('$', limit = 2)
    val rest = parts?.getOrNull(1)?.split('!')
    val fine = value != null && value.length <= 512 && parts!!.size == 2 && rest!!.size <= 2 && (listOf(parts[0]) + rest).all { PART.matches(it) && it != "." && it != ".." }
    if (!fine || space != null && value != space && !value!!.startsWith("$space!")) bad()
    return value!!
}
private fun name(value: String?): String {
    if (value.isNullOrEmpty() || value.length > 1024 || value.any { it.code < 32 || it.code == 127 || it.code in 0x202a..0x202e || it.code in 0x2066..0x2069 }) bad()
    return value
}
private fun shownName(value: String?): String = value.orEmpty().take(200)
    .filterNot { it.code < 32 || it.code == 127 || it.code in 0x202a..0x202e || it.code in 0x2066..0x2069 }.trim().ifEmpty { "Someone" }
private fun time(value: String?): Long? = try { value?.let { OffsetDateTime.parse(it).toInstant().toEpochMilli() } } catch (_: Exception) { null }
/** An earlier version gets its date in the name, so that it does not look like the present file. */
internal fun versionName(name: String, saved: Long, zone: java.time.ZoneId = java.time.ZoneId.systemDefault()): String {
    val at = " (" + java.time.format.DateTimeFormatter.ofPattern("yyyy-MM-dd HH.mm", Locale.ROOT).format(java.time.Instant.ofEpochMilli(saved).atZone(zone)) + ")"
    val dot = name.lastIndexOf('.'); return if (dot > 0) name.substring(0, dot) + at + name.substring(dot) else name + at
}
/** A name that works on every device. Returned in the one form in which Drive stores letters. */
internal fun portableName(input: String): String {
    val n = Normalizer.normalize(input, Normalizer.Form.NFC)
    if (n.isEmpty() || n != n.trim() || n == "." || n == ".." || n.endsWith('.') || n.toByteArray(Charsets.UTF_8).size > 255 ||
        n.any { it in "<>:\"/\\|?*%" || it == '\uFFFD' } ||
        n.codePoints().anyMatch { Character.getType(it).toByte() in setOf(Character.CONTROL, Character.FORMAT, Character.SURROGATE) } ||
        Regex("(?i)^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\\.|$)").containsMatchIn(n))
        fail("invalid", "This name does not work on every device. Avoid \\ / : * ? \" < > | % and a dot or space at the end.")
    return n
}

/**
 * Talks to one Drive for one person. All calls block and are made one after another or side
 * by side by the caller. A change is sent once and confirmed by reading what is there now.
 */
internal class DriveClient(private val origin: URI, private val http: Http, private val tokens: Tokens,
    private val pause: (Long) -> Unit = { Thread.sleep(it) }) {

    /** sure = false: reading, which may be repeated. */
    private fun send(method: String, path: String, headers: Map<String, String> = emptyMap(), body: ByteArray? = null,
        auth: Boolean = true, read: Boolean = false, limit: Int = MAX_ANSWER, stream: ((HttpAnswer) -> OutputStream?)? = null): HttpAnswer {
        var tries = 0
        var refused = false
        while (true) {
            val token = if (auth) tokens.current() else null
            val all = headers + if (token != null) mapOf("Authorization" to "Bearer $token") else emptyMap()
            val answer = try { http.send(HttpAsk(method, URI(origin.toString() + path), all, body, stream, limit)) }
                catch (e: java.io.InterruptedIOException) {
                    if (e !is java.net.SocketTimeoutException) throw InterruptedException()
                    if (read && tries++ < 2) { pause(500L * tries); continue }
                    fail("network", "Drive did not answer in time.", e)
                }
                catch (e: IOException) {
                    if (Thread.interrupted()) throw InterruptedException()
                    if (read && tries++ < 2) { pause(500L * tries); continue }
                    fail("network", "Drive is not reachable.", e)
                }
            if (token != null && answer.status == 401) {
                // Once with a new token. A server that refuses this one as well does not accept the session.
                tokens.reject(token)
                if (!refused) { refused = true; continue }
                fail("session", "Your session has ended. Sign in again.")
            }
            return answer
        }
    }
    private fun graph(path: String, body: JSONObject? = null): Any {
        val answer = if (body == null) send("GET", path, mapOf("Accept" to "application/json"), read = true)
            else send("POST", path, mapOf("Accept" to "application/json", "Content-Type" to "application/json"), body.toString().toByteArray(), read = true)
        when (answer.status) {
            200 -> return parseJson(answer)
            403, 404 -> fail("denied", "This is no longer there, or you are not allowed to open it.")
            409 -> fail("stale", "The folder changed while it was read. Try again.")
            else -> fail("network", "Drive could not answer (HTTP ${answer.status}).")
        }
    }
    private fun records(value: Any, max: Int = MAX_ITEMS): List<JSONObject> {
        if (value == JSONObject.NULL) return emptyList()
        val o = value as? JSONObject ?: bad()
        val list = if (o.has("value")) o.opt("value") as? JSONArray ?: bad() else JSONArray()
        if (list.length() > max) bad()
        return List(list.length()) { list.opt(it) as? JSONObject ?: bad() }
    }
    private fun item(o: JSONObject, space: String, path: List<String>? = null): Item {
        val id = identity(o.text("id"), space)
        if (id == space) bad()
        val remote = o.child("remoteItem") != null
        val folder = o.child("folder") != null
        val file = o.child("file") != null
        val size = if (o.has("size")) o.whole("size")?.takeIf { it >= 0 } ?: bad() else null
        return Item(id, space, name(o.text("name")), if (remote || folder == file) Kind.Other else if (folder) Kind.Folder else Kind.File,
            size, time(o.text("lastModifiedDateTime")), o.opt("@libre.graph.me.following") == true, path, tag = o.text("eTag")?.takeIf { it.length in 1..512 })
    }

    // Reading -------------------------------------------------------------------------

    /** Own and common spaces. What others share is listed by received(). */
    fun spaces(): List<Space> = records(graph("/graph/v1.0/me/drives"))
        .filter { it.text("driveType") !in setOf("mountpoint", "virtual") }
        .map { o ->
            val id = identity(o.text("id"))
            val quota = o.child("quota")
            Space(id, name(o.text("name")), identity(o.child("root")?.text("id"), id), o.text("driveType") == "personal",
                used = quota?.whole("used")?.takeIf { it >= 0 }, total = quota?.whole("total")?.takeIf { it > 0 })
        }.also { list -> if (list.map { it.id }.toSet().size != list.size) bad() }

    fun children(space: String, folder: String): List<Item> {
        val path = "/graph/v1.0/drives/${enc(identity(space))}/items/${enc(identity(folder, space))}/children"
        val all = LinkedHashMap<String, Item>()
        var query = "?gc-page-size=200"
        var digest: String? = null
        var previous: String? = null
        repeat(32) { page ->
            val answer = graph(path + query) as? JSONObject ?: bad()
            val list = records(answer)
            val next = if (answer.has("@odata.nextLink")) PAGE.matchEntire(answer.text("@odata.nextLink").orEmpty()) ?: bad() else null
            if ((page > 0 || next != null) && list.size !in 1..200 || all.size + list.size > MAX_ITEMS) bad()
            for (o in list) {
                val i = item(o, space)
                // The pages are sorted by identity, so a repeated or missing one is noticed.
                if (all.put(i.id, i) != null || (page > 0 || next != null) && previous?.let { i.id <= it } == true) bad()
                previous = i.id
            }
            if (next == null) return all.values.toList()
            if (next.groupValues[1].toInt() != all.size || digest != null && digest != next.groupValues[2]) bad()
            digest = next.groupValues[2]; query = next.value
        }
        bad()
    }
    // Recent and starred items come from the search of the server.
    private fun found(query: JSONObject, spaces: List<Space>, wanted: (JSONObject) -> Boolean): List<Item> {
        val body = JSONObject().put("requests", JSONArray().put(query.put("entityTypes", JSONArray().put("driveItem")).put("from", 0)))
        val container = records(graph("/graph/v1beta1/search/query", body), 1).singleOrNull()?.opt("hitsContainers") as? JSONArray
        val hits = (container?.opt(0) as? JSONObject ?: bad()).opt("hits") as? JSONArray ?: return emptyList()
        if (hits.length() > 500) bad()
        val known = spaces.map { it.id }.toSet()
        return List(hits.length()) { (hits.opt(it) as? JSONObject)?.child("resource") }.filterNotNull()
            .filter { it.child("remoteItem") == null && wanted(it) && it.child("parentReference")?.text("driveId") in known }
            .map { o ->
                val parent = o.child("parentReference")!!
                item(o, parent.text("driveId")!!, parent.text("path").orEmpty().split('/').filter { it.isNotEmpty() }.map { name(it) })
            }.filter { it.kind != Kind.Other }.distinctBy { it.id }
    }
    fun recent(spaces: List<Space>): List<Item> = found(JSONObject().put("query", JSONObject().put("queryString", "type:file")).put("size", 100)
        .put("sortProperties", JSONArray().put(JSONObject().put("name", "lastModifiedDateTime").put("isDescending", true))), spaces) { it.child("file") != null }
    /** Photos, videos and sound, the newest of each. */
    fun media(spaces: List<Space>): MediaLists {
        val (images, videos, audio) = listOf("image", "video", "audio").map { kind ->
            found(JSONObject().put("query", JSONObject().put("queryString", "mediatype:$kind")).put("size", MEDIA)
                .put("sortProperties", JSONArray().put(JSONObject().put("name", "lastModifiedDateTime").put("isDescending", true))), spaces) { it.child("file") != null } }
        return MediaLists((images + videos).distinctBy { it.id }.sortedByDescending { it.modified ?: 0 }, audio, maxOf(images.size, videos.size, audio.size) >= MEDIA)
    }
    fun starred(spaces: List<Space>): List<Item> = found(JSONObject().put("query", JSONObject().put("queryString", "is:favorite")).put("size", 500), spaces) {
        it.opt("@libre.graph.me.following") == true }
    fun star(item: Item, on: Boolean) {
        val answer = if (on) send("POST", "/graph/v1.0/me/drive/items/${enc(item.id)}/follow") else send("DELETE", "/graph/v1.0/me/drive/following/${enc(item.id)}")
        if (answer.status !in if (on) listOf(200, 201) else listOf(204, 400, 404)) fail("denied", if (on) "The star could not be set." else "The star could not be removed.")
    }
    /** What others share with this person, with the space it is in. */
    fun received(): List<Pair<Item, Space>> = records(graph("/graph/v1beta1/me/drive/sharedWithMe"))
        .filter { it.opt("@UI.Hidden") != true && it.child("remoteItem") != null }
        .map { o ->
            val r = o.child("remoteItem")!!
            val space = identity(r.child("parentReference")?.text("driveId"))
            val rights = (r.opt("permissions") as? JSONArray)?.let { p -> List(p.length()) { i -> (p.opt(i) as? JSONObject)?.opt("roles") as? JSONArray } }.orEmpty().filterNotNull()
            val edit = rights.any { roles -> roles.length() == 1 && roles.opt(0) in EDIT }
            val by = shownName((r.child("createdBy")?.child("user") ?: o.child("createdBy")?.child("user"))?.text("displayName"))
            val i = item(r, space)
            i.copy(starred = false, path = emptyList(), by = by) to Space(space, by, i.id, received = true, edit = edit)
        }.filter { it.first.kind != Kind.Other }
    /** The folders with these names, one inside the other. */
    fun findPath(space: Space, names: List<String>): List<Item> {
        val trail = mutableListOf<Item>()
        for (n in names) trail += children(space.id, trail.lastOrNull()?.id ?: space.root).singleOrNull { it.name == n && it.kind == Kind.Folder }
            ?: fail("stale", "This is no longer in its folder. The list may be a moment old.")
        return trail
    }
    /** Who may open an item. Rights on the folders above hold as well, but are not listed here. */
    fun rights(space: String, id: String): List<Right> = records(graph("/graph/v1beta1/drives/${enc(identity(space))}/items/${enc(identity(id, space))}/permissions"), 500).map { o ->
        val permission = o.text("id")?.takeIf { PERMISSION.matches(it) } ?: bad()
        val roles = o.opt("roles") as? JSONArray
        val role = if (roles?.length() != 1) "other" else when (roles.opt(0)) { VIEW -> "view"; in EDIT -> "edit"; else -> "other" }
        val made = time(o.text("createdDateTime")); val until = time(o.text("expirationDateTime"))
        val to = o.child("grantedToV2"); val group = to?.child("group"); val who = group ?: to?.child("user")
        if (o.child("link") != null) Right(permission, "other", "link", permission, "Link", made, until)
        else Right(permission, role, if (group != null) "group" else "person", who?.text("id")?.takeIf { PERMISSION.matches(it) } ?: bad(), shownName(who.text("displayName")), made, until)
    }
    /** The folders on the way to an item, without the space itself, the outermost first. */
    fun wayTo(space: String, id: String): List<Step> {
        val way = ArrayDeque<Step>(); val seen = hashSetOf<String>()
        var at = identity(id, space)
        while (seen.add(at) && seen.size <= 65) {
            val o = graph("/graph/v1.0/drives/${enc(space)}/items/${enc(at)}") as? JSONObject ?: bad()
            if (o.text("id") != at) bad()
            if (o.child("root") != null) return way.toList()
            if (at != id) way.addFirst(Step(at, name(o.text("name"))))
            at = identity(o.child("parentReference")?.text("id"), space)
            if (at == space) return way.toList()
        }
        bad()
    }
    /** One item of the own spaces, wherever it is. Null if it is gone. */
    fun one(id: String): Item? {
        val space = identity(id).substringBefore('!')
        val o = try { graph("/graph/v1.0/drives/${enc(space)}/items/${enc(id)}") as? JSONObject ?: bad() } catch (e: DriveFailure) { if (e.code == "denied") return null; throw e }
        if (o.text("id") != id || o.child("root") != null) return null
        return item(o, space, o.child("parentReference")?.text("path").orEmpty().split('/').filter { it.isNotEmpty() }.map { name(it) })
    }
    // Looks and pins: properties which the server keeps for Drive, see apps/web/src/looks.mjs.
    private fun properties(id: String, name: String, depth: Int): List<Element> {
        val query = """<?xml version="1.0"?><d:propfind xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns" xmlns:g="$OWN"><d:prop><oc:fileid/><g:$name/></d:prop></d:propfind>"""
        val answer = send("PROPFIND", "/dav/spaces/${enc(identity(id))}", mapOf("Depth" to "$depth", "Content-Type" to "application/xml"), query.toByteArray(), read = true)
        if (answer.status != 207) fail(if (answer.status in listOf(403, 404)) "denied" else "network", "This could not be read.")
        return responses(answer.body)
    }
    /** False: the connection broke, only a later look can tell what happened. */
    private fun keep(id: String, name: String, value: String): Boolean {
        if (!KEPT.matches(value)) bad()
        val prop = if (value.isEmpty()) "<d:remove><d:prop><g:$name/></d:prop></d:remove>" else "<d:set><d:prop><g:$name>$value</g:$name></d:prop></d:set>"
        val body = """<?xml version="1.0"?><d:propertyupdate xmlns:d="DAV:" xmlns:g="$OWN">$prop</d:propertyupdate>"""
        val answer = try { send("PROPPATCH", "/dav/spaces/${enc(identity(id))}", mapOf("Content-Type" to "application/xml"), body.toByteArray()) } catch (e: DriveFailure) { if (e.code == "network") return false; throw e }
        if (answer.status in listOf(403, 404)) fail("denied", "You are not allowed to change this, or it is no longer there.")
        return answer.status == 207
    }
    /** The looks of the folders in a folder. */
    fun looks(space: String, folder: String): Map<String, FolderLook> = properties(identity(folder, space), "look", 1)
        .mapNotNull { r -> r.text(OC, "fileid")?.let { it to FolderLook.read(r.text(OWN, "look")) } }.toMap()
    fun look(id: String): FolderLook = FolderLook.read(properties(id, "look", 0).singleOrNull()?.text(OWN, "look"))
    fun setLook(item: Item, look: FolderLook) {
        if (item.kind != Kind.Folder || FolderLook.read(look.write()) != look) bad()
        confirm(keep(item.id, "look", look.write()), { look(item.id) }) { it == look }
    }
    /** The folders on the dashboard, in their order. Only the own space keeps them. */
    fun pins(space: String): List<String> = properties(space, "pins", 0).singleOrNull()?.text(OWN, "pins").orEmpty().split(' ').filter { PIN.matches(it) }.distinct().take(MAX_PINS)
    fun setPins(space: String, ids: List<String>) {
        val list = ids.distinct()
        if (list.any { !PIN.matches(it) }) bad()
        if (list.size > MAX_PINS) fail("invalid", "At most $MAX_PINS folders can be pinned.")
        confirm(keep(space, "pins", list.joinToString(" ")), { pins(space) }) { it == list }
    }
    fun revoke(space: String, id: String, permission: String) {
        if (!PERMISSION.matches(permission)) bad()
        val answered = change("DELETE", "/graph/v1beta1/drives/${enc(identity(space))}/items/${enc(identity(id, space))}/permissions/${enc(permission)}", gone = true)
        confirm(answered, { rights(space, id) }) { l -> l.none { it.permission == permission } }
    }
    /** Somebody else with an account here, by a part of the name. The server tells no more than the name. */
    fun findPeople(text: String): List<Person> {
        val term = Normalizer.normalize(text, Normalizer.Form.NFC).map { if (it in "\"\\" || it.code < 32) ' ' else it }.joinToString("").trim()
        if (term.length !in 3..200) fail("invalid", "Type at least three letters.")
        fun person(o: JSONObject) = Person(o.text("id")?.takeIf { PERMISSION.matches(it) } ?: bad(), shownName(o.text("displayName")))
        val me = person(graph("/graph/v1.0/me") as? JSONObject ?: bad()).id
        return records(graph("/graph/v1.0/users?%24search=" + enc("\"$term\""))).map(::person).filter { it.id != me }.take(20)
    }
    /** Gives a right to one person. What the list says afterwards decides, also if the answer got lost. */
    fun grant(item: Item, person: String, edit: Boolean) {
        if (!PERMISSION.matches(person) || item.kind == Kind.Other) bad()
        val role = if (!edit) VIEW else if (item.kind == Kind.Folder) EDIT_FOLDER else EDIT_FILE
        val body = JSONObject().put("recipients", JSONArray().put(JSONObject().put("objectId", person).put("@libre.graph.recipient.type", "user"))).put("roles", JSONArray().put(role))
        val answered = try {
            val answer = send("POST", "/graph/v1beta1/drives/${enc(item.space)}/items/${enc(item.id)}/invite", mapOf("Content-Type" to "application/json", "Accept" to "application/json"), body.toString().toByteArray())
            when (answer.status) {
                200, 201 -> true
                409 -> fail("conflict", "This person can open it already.")
                400, 403, 404 -> fail("denied", "You are not allowed to share this, or it is no longer there.")
                else -> false
            }
        } catch (e: DriveFailure) { if (e.code != "network") throw e; false }
        confirm(answered, { rights(item.space, item.id) }) { l -> l.any { it.id == person && it.role == if (edit) "edit" else "view" } }
    }
    /** What the server keeps of a file, the newest first. Null if this person may not see it. */
    fun earlier(item: Item): List<Version>? {
        val query = """<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:getcontentlength/></d:prop></d:propfind>"""
        val answer = send("PROPFIND", "/dav/meta/${enc(item.id)}/v", mapOf("Depth" to "1", "Content-Type" to "application/xml"), query.toByteArray(), read = true)
        if (answer.status in listOf(403, 404)) return null
        if (answer.status != 207) fail("network", "The versions could not be read.")
        val base = "/dav/meta/${item.id}/"; val own = item.id.substringAfter('!') + ".REV."
        return responses(answer.body).mapNotNull { r ->
            val path = try { URLDecoder.decode(r.text("DAV:", "href").orEmpty().replace("+", "%2B"), "UTF-8") } catch (_: Exception) { bad() }
            if (path == base) return@mapNotNull null
            // The key holds the time at which the content was saved.
            if (!path.startsWith(base + "v/" + own)) bad()
            val key = path.removePrefix(base + "v/"); val time = SAVED.matchEntire(key.removePrefix(own)) ?: bad()
            Version(key, time(time.groupValues[1] + time.groupValues[2] + "Z") ?: bad(), r.text("DAV:", "getcontentlength")?.toLongOrNull()?.takeIf { it >= 0 } ?: bad())
        }.also { l -> if (l.map { it.key }.toSet().size != l.size) bad() }.sortedByDescending { it.saved }
    }
    /** For how many days they are kept. Null: not known, or without an end. */
    fun versionDays(): Int? = days("versionDays")
    /** After how many days the server deletes what is in the trash. Null: not known, or never. */
    fun trashDays(): Int? = days("trashDays")
    private fun days(name: String): Int? = try {
        val answer = send("GET", "/settings.json", mapOf("Accept" to "application/json"), auth = false, read = true, limit = 1024)
        if (answer.status == 200) (parseJson(answer) as? JSONObject)?.whole(name)?.takeIf { it in 1..9999 }?.toInt() else null
    } catch (e: DriveFailure) { if (e.code == "session") throw e; null }
    /** Sent once. The present content becomes an earlier version. */
    fun restoreVersion(item: Item, version: Version) {
        val answered = change("COPY", "/dav/meta/${enc(item.id)}/v/${enc(version.key)}")
        confirm(answered, { earlier(item) ?: bad() }) { l -> l.none { it.key == version.key } }
    }
    /** File names in and below a folder. "limited" if not everything was looked at. */
    fun search(space: String, folder: String, text: String): Pair<List<Item>, Boolean> {
        val term = nameKey(text.trim())
        if (term.isEmpty() || term.length > 256) fail("invalid", "Type what you are looking for.")
        val queue = ArrayDeque(listOf(folder to emptyList<String>()))
        val seen = hashSetOf(folder)
        val results = mutableListOf<Item>()
        var folders = 0
        while (queue.isNotEmpty()) {
            if (folders++ >= 64 || results.size >= 200) return results to true
            val (id, path) = queue.removeFirst()
            for (i in children(space, id)) {
                if (nameKey(i.name).contains(term)) results += i.copy(path = path)
                if (i.kind == Kind.Folder && path.size < 32 && seen.add(i.id)) queue.add(i.id to path + i.name)
            }
        }
        return results to false
    }
    /** A small JPEG or PNG made by the server, or null if there is none. whole: nothing is cut off to fill a square. */
    fun picture(item: Item, pixels: Int, whole: Boolean = false): ByteArray? {
        val answer = send("GET", "/dav/spaces/${enc(item.id)}?preview=1&x=$pixels&y=$pixels&processor=${if (whole) "fit" else "thumbnail"}", limit = if (pixels > 1000) 3 * MAX_PICTURE else MAX_PICTURE)
        return answer.body.takeIf { answer.status == 200 && answer.header("Content-Type")?.substringBefore(';') in setOf("image/jpeg", "image/png", "image/gif") }
    }

    // Changes -------------------------------------------------------------------------

    /** False: the connection broke, only a later look can tell what happened. */
    private fun change(method: String, path: String, headers: Map<String, String> = emptyMap(), gone: Boolean = false): Boolean {
        val answer = try { send(method, path, headers) } catch (e: DriveFailure) { if (e.code == "network") return false; throw e }
        when (answer.status) {
            201, 204 -> return true
            404 -> if (gone) return true else fail("denied", "This item is no longer there, or you are not allowed to change it.")
            403 -> fail("denied", "You are not allowed to change this item.")
            405, 409, 412 -> fail("conflict", "The name is already taken there, or the folder no longer exists. Nothing was changed.")
            423 -> fail("locked", "This item is locked by another program. Try again later.")
            425 -> fail("locked", "This file is still being processed. Try again shortly.")
            507 -> fail("denied", "There is not enough space left.")
            else -> return false
        }
    }
    private fun <T> confirm(answered: Boolean, read: () -> T, wanted: (T) -> Boolean): T {
        for (n in 1..3) {
            val now = try { read() } catch (e: DriveFailure) { if (e.code == "session") throw e; null }
            if (now != null && wanted(now)) return now
            if (n == 3 || now != null && answered) break
            pause(1000)
        }
        fail("uncertain", "The result could not be confirmed. Look at the folder before you try again.")
    }
    private fun into(space: String, folder: String, name: String) = "/dav/spaces/${enc(identity(folder, space))}/${enc(name)}"
    private fun free(list: List<Item>, name: String, except: String? = null) {
        if (list.any { it.id != except && nameKey(it.name) == nameKey(name) }) fail("conflict", "An item with this name is already there.")
    }
    fun createFolder(space: String, folder: String, input: String): Item {
        val name = portableName(input)
        val before = children(space, folder)
        free(before, name)
        val answered = change("MKCOL", into(space, folder, name))
        val old = before.map { it.id }.toSet()
        val now = confirm(answered, { children(space, folder) }) { l -> l.any { it.name == name && it.kind == Kind.Folder && it.id !in old } }
        return now.first { it.name == name && it.kind == Kind.Folder }
    }
    /** Also moves: the item is addressed by its identity, and nothing is replaced. */
    fun place(item: Item, folder: String, input: String = item.name) {
        val name = if (input == item.name) item.name else portableName(input)
        free(children(item.space, folder), name, item.id)
        val answered = change("MOVE", "/dav/spaces/${enc(item.id)}", mapOf("Destination" to origin.toString() + into(item.space, folder, name), "Overwrite" to "F"))
        confirm(answered, { children(item.space, folder) }) { l -> l.any { it.id == item.id && it.name == name } }
    }
    fun remove(item: Item, folder: String) {
        val answered = change("DELETE", "/dav/spaces/${enc(item.id)}")
        confirm(answered, { children(item.space, folder) }) { l -> l.none { it.id == item.id } }
    }

    /** One of many that go at the same time: without reading the folder each time. The list is read once afterwards. */
    fun removeOne(item: Item) { if (!change("DELETE", "/dav/spaces/${enc(item.id)}")) fail("uncertain", "The connection broke. Look at what is there now.") }
    fun moveOne(item: Item, folder: String) {
        if (!change("MOVE", "/dav/spaces/${enc(item.id)}", mapOf("Destination" to origin.toString() + into(item.space, folder, item.name), "Overwrite" to "F"))) fail("uncertain", "The connection broke. Look at what is there now.")
    }

    // Trash ---------------------------------------------------------------------------

    fun trash(space: String): List<Trashed> {
        val query = """<?xml version="1.0"?><d:propfind xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns"><d:prop><oc:trashbin-original-location/><oc:trashbin-delete-timestamp/><d:getcontentlength/><d:resourcetype/></d:prop></d:propfind>"""
        val answer = send("PROPFIND", "/dav/spaces/trash-bin/${enc(identity(space))}", mapOf("Depth" to "1", "Content-Type" to "application/xml"), query.toByteArray(), read = true)
        if (answer.status in listOf(403, 404)) fail("denied", "You are not allowed to see this trash.")
        if (answer.status != 207) fail("network", "The trash could not be read.")
        val base = "/dav/spaces/trash-bin/$space/"
        return responses(answer.body).mapNotNull { r ->
            val path = try { URLDecoder.decode(r.text("DAV:", "href").orEmpty().replace("+", "%2B"), "UTF-8") } catch (_: Exception) { bad() }
            if (path == base) return@mapNotNull null
            val key = path.removePrefix(base).removeSuffix("/")
            val parts = r.text(OC, "trashbin-original-location").orEmpty().split('/')
            val deleted = r.text(OC, "trashbin-delete-timestamp")?.toLongOrNull()
            if (!path.startsWith(base) || !Regex("[A-Za-z0-9_-]{1,128}").matches(key) || deleted == null ||
                parts.any { p -> p.isEmpty() || p == "." || p == ".." || p.any { it.code < 32 || it.code == 127 } }) bad()
            val folder = r.first("DAV:", "resourcetype")?.first("DAV:", "collection") != null
            Trashed(key, parts.last(), folder, parts.dropLast(1), deleted * 1000, if (folder) null else r.text("DAV:", "getcontentlength")?.toLongOrNull())
        }.sortedByDescending { it.deleted }
    }
    fun restore(space: String, entry: Trashed) {
        val target = (entry.parents + entry.name).joinToString("/") { enc(it) }
        val answered = try { change("MOVE", "/dav/spaces/trash-bin/${enc(space)}/${enc(entry.key)}", mapOf("Destination" to "$origin/dav/spaces/${enc(space)}/$target", "Overwrite" to "F")) }
            catch (e: DriveFailure) {
                if (e.code != "conflict") throw e
                fail("conflict", if (entry.parents.isEmpty()) "Not restored: an item with this name already exists. Rename that one first."
                    else "Not restored: its folder “${entry.parents.joinToString(" / ")}” no longer exists, or the name is taken there.")
            }
        confirm(answered, { trash(space) }) { l -> l.none { it.key == entry.key } }
    }
    /** For good. Repeating it is safe. */
    fun purge(space: String, entry: Trashed) {
        repeat(3) { if (change("DELETE", "/dav/spaces/trash-bin/${enc(space)}/${enc(entry.key)}", gone = true)) return; pause(1000) }
        fail("uncertain", "The result could not be confirmed. Look at the trash again.")
    }

    // Transfers -----------------------------------------------------------------------

    /** The checksum which the server calculated from what it stores, or null while it has none. */
    private fun checksum(id: String): String? {
        val query = """<?xml version="1.0"?><d:propfind xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns"><d:prop><oc:fileid/><oc:checksums/></d:prop></d:propfind>"""
        val answer = send("PROPFIND", "/dav/spaces/${enc(id)}", mapOf("Depth" to "0", "Content-Type" to "application/xml"), query.toByteArray(), read = true)
        if (answer.status == 425) return null
        if (answer.status != 207) fail(if (answer.status in listOf(403, 404)) "denied" else "network", "The stored file could not be checked.")
        val only = responses(answer.body).singleOrNull() ?: bad()
        if (only.text(OC, "fileid") != id) bad()
        return Regex("(?:^| )ADLER32:([0-9a-f]{8})(?: |$)").find(only.first(OC, "checksums")?.text(OC, "checksum").orEmpty())?.groupValues?.get(1)
    }
    private inner class Patience(private val tell: () -> Unit) {
        private var failures = 0
        fun progress() { failures = 0 }
        fun wait(e: DriveFailure) { if (failures >= WAITS.size) throw e; tell(); pause(1000L * WAITS[failures++]) }
    }
    /** Writes the content once, in order. After an interruption it goes on where it stopped. begun: what is there from an earlier attempt;
     *  out then only gets the rest. tagged: gets what an attempt can be continued with. */
    fun download(item: Item, out: OutputStream, begun: Begun? = null, tagged: (String) -> Unit = {}, progress: (Progress) -> Unit = {}) {
        val size = item.size ?: bad()
        if (size > MAX_FILE) fail("invalid", "Files over 2 GB cannot be downloaded here.")
        val sum = Adler32()
        // An earlier version has no checksum of its own to ask for; the server names it with the content.
        val sha = if (item.version == null) null else java.security.MessageDigest.getInstance("SHA-1")
        var stated: String? = null
        val source = if (item.version == null) "/dav/spaces/${enc(item.id)}" else "/dav/meta/${enc(item.id)}/v/${enc(item.version)}"
        var done = 0L
        var version: String? = null
        if (begun != null) { version = begun.tag; begun.read { b, n -> sum.update(b, 0, n); sha?.update(b, 0, n); done += n }; if (done >= size) fail("stale", "The file changed. Open its folder again and repeat the download.") }
        val patience = Patience { progress(Progress(done, size, true)) }
        while (done < size) try {
            val headers = mapOf("Range" to "bytes=$done-${size - 1}") + version?.let { mapOf("If-Range" to it, "If-Match" to it) }.orEmpty()
            val start = done
            val answer = send("GET", source, headers, stream = { head ->
                if (head.status != 206) null else {
                    val tag = head.header("ETag")
                    if (head.header("OC-FileId") != item.id || head.header("Content-Range") != "bytes $start-${size - 1}/$size" ||
                        tag == null || version != null && tag != version) fail("stale", "The file changed. Open its folder again and repeat the download.")
                    if (version == null && tag.startsWith("\"")) tagged(tag)
                    version = tag; if (stated == null) stated = head.header("OC-Checksum")?.takeIf { it.startsWith("SHA1:") }?.removePrefix("SHA1:")
                    object : OutputStream() {
                        override fun write(b: Int) = write(byteArrayOf(b.toByte()), 0, 1)
                        override fun write(b: ByteArray, off: Int, len: Int) {
                            if (done + len > size) fail("stale", "The file changed. Open its folder again and repeat the download.")
                            try { out.write(b, off, len) } catch (e: IOException) { fail("storage", "The file could not be saved on this phone. There may not be enough space.", e) }
                            sum.update(b, off, len); sha?.update(b, off, len); done += len; patience.progress(); progress(Progress(done, size))
                        }
                    }
                }
            })
            when (answer.status) {
                206 -> if (done < size) fail("network", "The connection was interrupted.")
                403, 404 -> fail("denied", "This file is no longer there, or you are not allowed to open it.")
                412, 416, 200 -> fail("stale", "The file changed. Open its folder again and repeat the download.")
                else -> fail("network", "Drive could not answer (HTTP ${answer.status}).")
            }
        } catch (e: DriveFailure) {
            // A weak version cannot be continued.
            if (e.code != "network" || done > 0 && version?.startsWith("\"") != true) throw e
            patience.wait(e)
        }
        if (sha != null) { if (stated != null && stated != sha.digest().joinToString("") { "%02x".format(it) }) fail("integrity", "The downloaded version is damaged. Download it again."); return }
        // Without a stored checksum there is nothing to compare with.
        val stored = if (size == 0L) null else try { checksum(item.id) } catch (e: DriveFailure) { if (e.code == "session") throw e; null }
        if (stored != null && stored != "%08x".format(sum.value)) fail("integrity", "The downloaded file is damaged. Download it again.")
    }
    /** A part of the content, for playing it. tag: what the part before came with; a file that changed meanwhile is refused. */
    fun piece(item: Item, from: Long, length: Int, tag: String?): Pair<String, ByteArray> {
        val size = item.size ?: bad(); val to = from + length - 1
        if (length !in 1..4 * 1024 * 1024 || from < 0 || to >= size) bad()
        val out = java.io.ByteArrayOutputStream(length); var seen = ""
        val answer = send("GET", "/dav/spaces/${enc(item.id)}", mapOf("Range" to "bytes=$from-$to") + tag?.let { mapOf("If-Match" to it) }.orEmpty(), read = true, stream = { head ->
            if (head.status != 206) null else {
                seen = head.header("ETag").orEmpty(); out.reset()
                if (head.header("OC-FileId") != item.id || head.header("Content-Range") != "bytes $from-$to/$size" || seen.isEmpty() || tag != null && tag != seen) fail("stale", "The file changed.")
                object : OutputStream() {
                    override fun write(b: Int) = write(byteArrayOf(b.toByte()), 0, 1)
                    override fun write(b: ByteArray, off: Int, len: Int) { if (out.size() + len > length) bad(); out.write(b, off, len) }
                }
            }
        })
        if (answer.status in listOf(403, 404)) fail("denied", "This file is no longer there, or you are not allowed to open it.")
        if (answer.status != 206) fail(if (answer.status in listOf(412, 416, 200)) "stale" else "network", "Drive could not answer (HTTP ${answer.status}).")
        if (out.size() != length) fail("network", "The connection was interrupted.")
        return seen to out.toByteArray()
    }
    /**
     * Creates a new file and never replaces one. "open" gives the content from an offset on.
     * What the server stored is compared before the upload counts as done.
     */
    fun upload(space: String, folder: String, input: String, size: Long, open: (Long) -> InputStream, progress: (Progress) -> Unit = {}): Item {
        val name = portableName(input)
        if (size !in 1..MAX_FILE) fail("invalid", "Choose a file that is not empty and not larger than 2 GB.")
        var done = 0L
        var id: String? = null
        val patience = Patience { progress(Progress(done, size, true)) }
        var before: Set<String>
        var path: String
        while (true) {
            // Nothing was sent before the server answered this, so it may be asked once more.
            try {
                val list = children(space, folder)
                free(list, name); before = list.map { it.id }.toSet()
                val body = JSONObject().put("item", JSONObject().put("name", name).put("fileSize", size).put("@microsoft.graph.conflictBehavior", "fail"))
                val answer = send("POST", "/graph/v1.0/drives/${enc(identity(space))}/items/${enc(identity(folder, space))}/createUploadSession",
                    mapOf("Content-Type" to "application/json", "Accept" to "application/json", "If-None-Match" to "*"), body.toString().toByteArray(), limit = 16384)
                when (answer.status) {
                    200 -> Unit
                    412 -> fail("conflict", "An item with this name is already there.")
                    507 -> fail("denied", "There is not enough space left.")
                    400, 403, 404, 501 -> fail("denied", "You are not allowed to add files here.")
                    else -> fail("network", "Drive could not answer (HTTP ${answer.status}).")
                }
                val receipt = parseJson(answer) as? JSONObject ?: bad()
                path = receipt.text("uploadUrl")?.takeIf { it.length <= 8198 && UPLOAD_PATH.matches(it) } ?: bad()
                if (receipt.text("protocol") != "tus" || receipt.whole("uploadLength") != size) bad()
                break
            } catch (e: DriveFailure) { if (e.code != "network") throw e; patience.wait(e) }
        }
        val sum = Adler32()
        var summed = 0L
        var chunk = 1024 * 1024
        var source: InputStream? = null
        var asked = 0L
        try {
            var ask = false
            while (done < size) try {
                if (ask) {
                    val head = send("HEAD", path, mapOf("Tus-Resumable" to TUS), auth = false)
                    val at = head.header("Upload-Offset")?.toLongOrNull()
                    if (head.status == 404 && asked == size) break
                    if (head.status == 410) fail("expired", "The upload took too long. Start it again.")
                    if (head.status in listOf(408, 423, 429) || head.status >= 500) fail("network", "Drive could not answer (HTTP ${head.status}).")
                    if (head.status != 200 || at == null || at < done || at > asked || head.header("Upload-Length") != size.toString()) unclear()
                    if (at != done) { source?.close(); source = null; done = at }
                    ask = false
                    if (done == size) break
                }
                val from = done
                val length = minOf(chunk.toLong(), size - from).toInt()
                val bytes = try {
                    val s = source ?: open(from).also { source = it }
                    ByteArray(length).also { var n = 0; while (n < length) { val r = s.read(it, n, length - n); if (r < 0) throw IOException("shorter"); n += r } }
                } catch (e: IOException) { fail("changed", "The file changed or can no longer be read. Choose it again.", e) }
                if (from + length > summed) { val skip = (summed - from).toInt(); sum.update(bytes, skip, length - skip); summed = from + length }
                asked = from + length
                val began = System.nanoTime()
                val answer = try { send("PATCH", path, mapOf("Tus-Resumable" to TUS, "Upload-Offset" to "$from", "Content-Type" to "application/offset+octet-stream"), bytes, auth = false) }
                    catch (e: DriveFailure) { source?.close(); source = null; throw e }
                if (answer.status in listOf(408, 409, 423, 429) || answer.status >= 500) { source?.close(); source = null; fail("network", "Drive could not answer (HTTP ${answer.status}).") }
                if (answer.status == 410) fail("expired", "The upload took too long. Start it again.")
                val named = answer.header("OC-FileId")
                if (answer.status != 204 || answer.header("Upload-Offset") != "$asked" || named == null || identity(named, space) in before || id != null && id != named) unclear()
                id = named; done = asked; patience.progress(); progress(Progress(done, size))
                val millis = (System.nanoTime() - began) / 1_000_000
                chunk = if (millis < 1500) minOf(chunk * 2, 4 * 1024 * 1024) else if (millis > 6000) maxOf(chunk / 2, 1024 * 1024) else chunk
            } catch (e: DriveFailure) { if (e.code != "network") throw e; patience.wait(e); ask = true }
        } finally { source?.close() }
        // Ends after a while: the server may still be putting the file together.
        var left = 30 + size / 33554432
        while (true) try {
            val there = children(space, folder).filter { nameKey(it.name) == nameKey(name) }
            val file = there.singleOrNull()
            if (file != null && (file.id in before || id != null && file.id != id || file.kind != Kind.File)) unclear()
            if (file != null && file.size == size) checksum(file.id)?.let { stored ->
                if (stored != "%08x".format(sum.value)) fail("integrity", "The stored file differs from yours. Delete it and upload it again.")
                return file
            }
            if (left-- <= 0) unclear()
            pause(1000)
        } catch (e: DriveFailure) { if (e.code != "network") throw e; patience.wait(e) }
    }
    private fun unclear(): Nothing = fail("uncertain", "The upload could not be confirmed. Look at the folder before you upload this file again.")
}

private const val OC = "http://owncloud.org/ns"
private const val OWN = "http://goreecloud.com/ns/drive"
internal const val MAX_PINS = 24
private val PIN = Regex("[A-Za-z0-9\$_-]+![A-Za-z0-9_-]+")
/** Only letters, digits and signs that need no escape. */
private val KEPT = Regex("[A-Za-z0-9 \$!_:-]*")
private fun Element.first(space: String, local: String): Element? = getElementsByTagNameNS(space, local).item(0) as? Element
private fun Element.text(space: String, local: String): String? = first(space, local)?.textContent
/** The answers of a WebDAV listing, each with only the properties that were found. */
private fun responses(body: ByteArray): List<Element> = try {
    val text = String(body, Charsets.UTF_8)
    if (text.contains("<!DOCTYPE", true) || text.contains("<!ENTITY", true)) bad()
    val root = DocumentBuilderFactory.newInstance().apply { isNamespaceAware = true; isExpandEntityReferences = false }.newDocumentBuilder().parse(body.inputStream()).documentElement
    if (root.namespaceURI != "DAV:" || root.localName != "multistatus") bad()
    val list = root.childNodes
    (0 until list.length).mapNotNull { list.item(it) as? Element }.also { if (it.size > MAX_ITEMS + 1) bad() }.onEach { r ->
        val parts = r.getElementsByTagNameNS("DAV:", "propstat")
        (0 until parts.length).map { parts.item(it) as Element }.filterNot { " 200 " in it.text("DAV:", "status") + " " }.forEach { r.removeChild(it) }
    }
} catch (e: DriveFailure) { throw e } catch (e: Exception) { fail("invalid", "The server did not answer as expected.", e) }
