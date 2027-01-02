// SPDX-License-Identifier: Apache-2.0
package com.goreecloud.drive

import java.io.IOException
import java.net.URI
import java.net.URLDecoder
import java.time.Instant
import java.util.Base64
import java.util.zip.Adler32
import org.json.JSONArray
import org.json.JSONObject

/**
 * A Drive in memory with made-up people and files, for tests and for looking at the
 * screens. Only in debug builds. It gives the answers which the real server gives; the
 * rehearsal in deploy/backend checks the client against that one.
 */
internal class FixtureDrive(private val clock: () -> Long = System::currentTimeMillis) : Http {
    class Node(val id: String, var name: String, var parent: String, val folder: Boolean, var data: ByteArray = byteArrayOf(), var modified: Long = 0, var starred: Boolean = false)
    class Gone(val key: String, val node: Node, val path: String, val at: Long)
    class Session(val parent: String, val name: String, val size: Int, val id: String) { var data = byteArrayOf() }

    val origin = URI("https://drive.fixture.test")
    val provider = "https://id.fixture.test"
    val space = "storage\$mine"
    val other = "storage\$anna"
    val nodes = LinkedHashMap<String, Node>()
    val trash = mutableListOf<Gone>()
    val sessions = HashMap<String, Session>()
    /** Rights by item, and how many earlier versions a file has. */
    val rights = HashMap<String, MutableList<JSONObject>>()
    val versions = HashMap<String, MutableList<Pair<Long, Int>>>()
    val people = linkedMapOf("person-1" to "Alex Example", "robin" to "Robin Lane", "sam" to "Sam Patel", "ada" to "Ada Berg", "adam" to "Adam Costa")
    /** What Drive keeps with an item: "ID look" and "ID pins". */
    val kept = HashMap<String, String>()
    val calls = mutableListOf<String>()
    /** Called before each request: may throw IOException, or give the answer itself. */
    var fault: ((HttpAsk) -> HttpAnswer?)? = null
    /** Called after the server did its work; throwing loses the answer. */
    var lost: ((HttpAsk) -> Unit)? = null
    var access = "access.one"; var refresh = "refresh-one"; var renewals = 0; var lifetime = 300
    /** slow: a pause after each piece of a download. */
    var pageSize = 200; var delay = 0L; var slow = 0L; var subject = "person-1"; var nonce: String? = null
    var expected: Map<String, String> = emptyMap()
    private var number = 0

    fun add(name: String, parent: String = space, folder: Boolean = false, data: ByteArray = byteArrayOf(), modified: Long = clock(), id: String? = null): Node =
        Node(id ?: "${parent.substringBefore('!')}!n${++number}", name, parent, folder, data, modified).also { nodes[it.id] = it }
    fun share(node: Node, id: String, name: String, edit: Boolean = false, at: Long = clock()) = rights.getOrPut(node.id) { mutableListOf() }.add(JSONObject().put("id", "share:${++number}")
        .put("roles", JSONArray().put(if (!edit) "b1e2218d-eef8-4d4c-b82d-0f1a1b48f3b5" else if (node.folder) "fb6c3e19-e378-47e5-b277-9732f9de6e21" else "2d00ce52-1fc2-4dbc-8b95-a73b73395f5a"))
        .put("createdDateTime", Instant.ofEpochMilli(at).toString()).put("grantedToV2", JSONObject().put("user", JSONObject().put("id", id).put("displayName", name))))
    private fun inside(parent: String) = nodes.values.filter { it.parent == parent }.sortedBy { it.id }
    private fun json(value: Any, status: Int = 200) = HttpAnswer(status, mapOf("Content-Type" to listOf("application/json")), value.toString().toByteArray())
    private fun empty(status: Int, vararg h: Pair<String, String>) = HttpAnswer(status, h.associate { it.first to listOf(it.second) })
    /** As on the real server, the tag of a folder changes with everything in it. */
    private fun tag(n: Node): String = "\"${n.id.substringAfter('!')}-${n.modified}" + (if (n.folder) "-" + inside(n.id).joinToString { it.name + tag(it) }.hashCode() else "-${n.data.size}") + "\""
    private fun adler(b: ByteArray) = "%08x".format(Adler32().also { it.update(b) }.value)
    private fun pathOf(id: String): String = nodes[id]?.let { n -> pathOf(n.parent).trimEnd('/') + "/" + n.name } ?: "/"
    private fun item(n: Node) = JSONObject().put("id", n.id).put("name", n.name).put("eTag", tag(n)).put("lastModifiedDateTime", Instant.ofEpochMilli(n.modified).toString())
        .put("@libre.graph.me.following", n.starred).put("parentReference", JSONObject().put("driveId", n.parent.substringBefore('!')).put("id", if (n.parent == space) "$space!top" else n.parent).put("path", pathOf(n.parent)))
        .also { if (n.folder) it.put("folder", JSONObject()) else it.put("file", JSONObject()).put("size", n.data.size) }
    /** As the app knows it. */
    fun item(id: String): Item = nodes[id]!!.let { Item(it.id, space, it.name, if (it.folder) Kind.Folder else Kind.File, if (it.folder) null else it.data.size.toLong(), it.modified, it.starred, tag = tag(it)) }
    private fun list(items: List<JSONObject>) = JSONObject().put("value", JSONArray(items))
    private fun decode(s: String) = URLDecoder.decode(s.replace("+", "%2B"), "UTF-8")
    private fun query(text: String?, plus: Boolean = false) = text.orEmpty().split('&').filter { it.isNotEmpty() }.associate {
        val v = it.substringAfter('=', ""); decode(it.substringBefore('=')) to if (plus) URLDecoder.decode(v, "UTF-8") else decode(v) }

    fun idToken(change: (JSONObject) -> Unit = {}): String {
        val b = Base64.getUrlEncoder().withoutPadding(); val now = clock() / 1000
        val claims = JSONObject().put("iss", "$provider/o/drive/").put("aud", "drive-client").put("sub", subject).put("name", "Alex Example").put("iat", now).put("exp", now + 300)
        nonce?.let { claims.put("nonce", it) }; change(claims)
        return listOf("{\"alg\":\"RS256\"}", claims.toString(), "signature").joinToString(".") { b.encodeToString(it.toByteArray()) }
    }

    /** The content of a file goes out beside the other answers. */
    private val content = ThreadLocal<(() -> Unit)?>()
    override fun send(ask: HttpAsk): HttpAnswer {
        val answer = first(ask); content.get()?.let { content.remove(); it() }; return answer
    }
    @Synchronized private fun first(ask: HttpAsk): HttpAnswer {
        if (delay > 0) Thread.sleep(delay)
        val path = decode(ask.url.rawPath)
        calls += ask.method + " " + path
        fault?.invoke(ask)?.let { return it }
        return answer(ask, path).also { if (ask.stream == null) lost?.invoke(ask) }
    }
    private fun answer(ask: HttpAsk, path: String): HttpAnswer {
        val q = query(ask.url.rawQuery)
        if (path == "/revoke") { if (query(String(ask.body!!), true)["token"] == refresh) refresh = "ended"; return empty(200) }
        if (ask.url.host == "id.fixture.test") return token(ask)
        if (path == "/.well-known/webfinger") return json(JSONObject().put("links", JSONArray().put(JSONObject().put("rel", "http://openid.net/specs/connect/1.0/issuer").put("href", "$provider/o/drive/")))
            .put("properties", JSONObject().put("http://opencloud.eu/ns/oidc/client_id", "drive-client").put("http://opencloud.eu/ns/oidc/scopes", JSONArray(listOf("openid", "profile", "offline_access")))))
        if (path == "/.well-known/openid-configuration") return json(JSONObject().put("issuer", "$provider/o/drive/").put("authorization_endpoint", "$provider/authorize")
            .put("token_endpoint", "$provider/token").put("revocation_endpoint", "$provider/revoke").put("code_challenge_methods_supported", JSONArray(listOf("S256"))))
        if (path.startsWith("/data/")) return transfer(ask, path)
        if (path == "/settings.json") return json(JSONObject().put("versionDays", 90).put("trashDays", 90))
        if (ask.headers["Authorization"] != "Bearer $access") return empty(401)
        val to = ask.headers["Destination"]?.let { decode(URI(it).rawPath) }
        if (path == "/graph/v1.0/me/drives") return json(list(listOf(
            JSONObject().put("id", space).put("name", "Alex").put("driveType", "personal").put("root", JSONObject().put("id", space)).put("quota", JSONObject().put("used", 6432100000L).put("total", 20000000000L)),
            JSONObject().put("id", "storage\$shares").put("name", "Shares").put("driveType", "virtual").put("root", JSONObject().put("id", "storage\$shares")),
            JSONObject().put("id", "storage\$shares!a:b:c").put("name", "Holiday").put("driveType", "mountpoint").put("root", JSONObject().put("id", "x:y")))))
        Regex("/graph/v1.0/drives/(.+)/items/(.+)/children").matchEntire(path)?.let { m ->
            val folder = m.groupValues[2]
            if (nodes[folder]?.folder != true && folder != space) return empty(404)
            val all = inside(folder); val at = Regex("""([0-9]+)\.""").find(q["gc-page-token"].orEmpty())?.groupValues?.get(1)?.toInt() ?: 0
            val page = all.drop(at).take(pageSize)
            return json(list(page.map(::item)).also { if (at + page.size < all.size) it.put("@odata.nextLink", "?gc-page-size=200&gc-page-token=${at + page.size}.${"a".repeat(64)}") })
        }
        // The top of a space has another name here than in the list of spaces, as on the real server.
        if (path == "/graph/v1.0/drives/$space/items/$space!top") return json(JSONObject().put("id", "$space!top").put("name", "Alex").put("root", JSONObject()))
        Regex("/graph/v1.0/drives/[^/]+/items/([^/]+)").matchEntire(path)?.let { m -> return nodes[m.groupValues[1]]?.let { json(item(it)) } ?: empty(404) }
        Regex("/graph/v1beta1/drives/[^/]+/items/([^/]+)/permissions(?:/(.+))?").matchEntire(path)?.let { m ->
            val list = rights[m.groupValues[1]] ?: mutableListOf()
            if (ask.method == "DELETE") return empty(if (list.removeAll { it.getString("id") == m.groupValues[2] }) 204 else 404)
            return json(if (list.isEmpty()) JSONObject() else list(list))
        }
        if (path == "/graph/v1.0/me") return json(JSONObject().put("id", subject).put("displayName", people[subject]))
        if (path == "/graph/v1.0/users") { val term = q["\$search"].orEmpty().trim('"').lowercase(); return json(list(people.filter { term in it.value.lowercase() }.map { JSONObject().put("id", it.key).put("displayName", it.value) })) }
        Regex("/graph/v1beta1/drives/[^/]+/items/([^/]+)/invite").matchEntire(path)?.let { m ->
            val b = JSONObject(String(ask.body!!)); val who = b.getJSONArray("recipients").getJSONObject(0).getString("objectId"); val n = nodes[m.groupValues[1]] ?: return empty(404)
            if (rights[n.id].orEmpty().any { it.getJSONObject("grantedToV2").getJSONObject("user").getString("id") == who }) return empty(409)
            share(n, who, people[who]!!, b.getJSONArray("roles").getString(0) != "b1e2218d-eef8-4d4c-b82d-0f1a1b48f3b5"); return json(JSONObject().put("value", JSONArray()))
        }
        Regex("/dav/meta/([^/]+)/v(?:/(.+))?").matchEntire(path)?.let { m ->
            val n = nodes[m.groupValues[1]] ?: return empty(404); val list = versions.getOrPut(n.id) { mutableListOf() }; fun key(v: Pair<Long, Int>) = n.id.substringAfter('!') + ".REV." + Instant.ofEpochMilli(v.first)
            if (ask.method == "PROPFIND") return xml("<d:response><d:href>/dav/meta/${n.id}/</d:href></d:response>" + list.joinToString("") { "<d:response><d:href>/dav/meta/${n.id}/v/${key(it)}</d:href><d:propstat><d:prop><d:getcontentlength>${it.second}</d:getcontentlength></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>" })
            val v = list.find { key(it) == m.groupValues[2] } ?: return empty(404)
            if (ask.method == "COPY") { list.remove(v); list.add(n.modified to n.data.size); n.data = ByteArray(v.second); n.modified = clock(); return empty(204) }
            val data = ByteArray(v.second); val head = HttpAnswer(206, mapOf("ETag" to listOf("\"v\""), "OC-FileId" to listOf(n.id), "Content-Range" to listOf("bytes 0-${data.size - 1}/${data.size}"),
                "OC-Checksum" to listOf("SHA1:" + java.security.MessageDigest.getInstance("SHA-1").digest(data).joinToString("") { "%02x".format(it) })))
            ask.stream!!(head)!!.write(data, 0, data.size); return head
        }
        if (path.endsWith("/createUploadSession")) {
            val folder = Regex(".*/items/(.+)/createUploadSession").matchEntire(path)!!.groupValues[1]; val i = JSONObject(String(ask.body!!)).getJSONObject("item")
            if (ask.headers["If-None-Match"] != "*" || inside(folder).any { it.name == i.getString("name") }) return empty(412)
            val cap = "/data/fixture.${++number}.signature"; sessions[cap] = Session(folder, i.getString("name"), i.getInt("fileSize"), "${folder.substringBefore('!')}!n${++number}")
            return json(JSONObject().put("uploadUrl", cap).put("protocol", "tus").put("uploadLength", i.getInt("fileSize")))
        }
        if (path == "/graph/v1beta1/search/query") {
            val r = JSONObject(String(ask.body!!)).getJSONArray("requests").getJSONObject(0); val asked = r.getJSONObject("query").getString("queryString"); val stars = asked == "is:favorite"; val kind = asked.substringAfter("mediatype:", "")
            val hits = nodes.values.filter { it.id.startsWith(space) && if (stars) it.starred else !it.folder && (kind.isEmpty() || fileType(it.name, false).name.lowercase() == kind) }.sortedByDescending { it.modified }.take(r.getInt("size"))
            return json(list(listOf(JSONObject().put("hitsContainers", JSONArray().put(JSONObject().put("hits", JSONArray(hits.map { JSONObject().put("resource", item(it)) })))))))
        }
        if (path == "/graph/v1beta1/me/drive/sharedWithMe") return json(list(nodes.values.filter { it.parent == other }.map { n ->
            JSONObject().put("@UI.Hidden", false).put("remoteItem", item(n).put("parentReference", JSONObject().put("driveId", other)).put("createdBy", JSONObject().put("user", JSONObject().put("displayName", "Anna Example")))
                .put("permissions", JSONArray().put(JSONObject().put("roles", JSONArray().put(if (n.name.startsWith("Our")) "fb6c3e19-e378-47e5-b277-9732f9de6e21" else "b1e2218d-eef8-4d4c-b82d-0f1a1b48f3b5"))))) }))
        Regex("/graph/v1.0/me/drive/(items|following)/([^/]+)(/follow)?").matchEntire(path)?.let { m -> val n = nodes[m.groupValues[2]] ?: return empty(404); n.starred = ask.method == "POST"; return empty(if (n.starred) 201 else 204) }
        if (path.startsWith("/dav/spaces/trash-bin/")) return trashed(ask, path, to)
        val id = path.removePrefix("/dav/spaces/")
        if (ask.method == "MKCOL") {
            val parent = id.substringBefore('/'); val name = id.substringAfter('/')
            if (inside(parent).any { it.name == name }) return empty(405)
            add(name, parent, true); return empty(201)
        }
        val text = String(ask.body ?: byteArrayOf())
        Regex("<g:(look|pins)").find(text)?.let { m ->
            val name = m.groupValues[1]
            if (id != space && id !in nodes) return empty(404)
            if (ask.method == "PROPPATCH") { val value = Regex("<g:$name>([^<]*)<").find(text)?.groupValues?.get(1); if (value == null) kept.remove("$id $name") else kept["$id $name"] = value
                return xml("<d:response><d:href>/dav/spaces/$id</d:href><d:propstat><d:prop><g:$name xmlns:g=\"http://goreecloud.com/ns/drive\"/></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>") }
            return xml((listOf(id) + if (ask.headers["Depth"] == "1") inside(id).map { it.id } else emptyList()).joinToString("") { i ->
                val value = kept["$i $name"]; val none = "<d:propstat><d:prop><x:$name xmlns:x=\"http://goreecloud.com/ns/drive\"/></d:prop><d:status>HTTP/1.1 404 Not Found</d:status></d:propstat>"
                "<d:response><d:href>/dav/spaces/$i</d:href><d:propstat><d:prop><oc:fileid>$i</oc:fileid>" + (if (value == null) "" else "<x:$name xmlns:x=\"http://goreecloud.com/ns/drive\">$value</x:$name>") + "</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat>" + (if (value == null) none else "") + "</d:response>" })
        }
        val n = nodes[id] ?: return empty(404)
        when (ask.method) {
            "PROPFIND" -> return xml("<d:response><d:href>/dav/spaces/$id</d:href><d:propstat><d:prop><oc:fileid>$id</oc:fileid><oc:checksums><oc:checksum>SHA1:00 MD5:00 ADLER32:${adler(n.data)}</oc:checksum></oc:checksums></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>")
            "MOVE" -> {
                val parent = to!!.removePrefix("/dav/spaces/").substringBefore('/'); val name = to.substringAfterLast('/')
                if (ask.headers["Overwrite"] != "F" || inside(parent).any { it !== n && it.name == name }) return empty(412)
                n.parent = parent; n.name = name; return empty(201)
            }
            "DELETE" -> { nodes.remove(id); trash += Gone("k${++number}", n, pathOf(n.parent).trim('/').let { if (it.isEmpty()) n.name else it + "/" + n.name }, clock()); return empty(204) }
        }
        if (q["preview"] == "1") return if (n.name.endsWith(".jpg") && n.data.isNotEmpty()) HttpAnswer(200, mapOf("Content-Type" to listOf("image/jpeg")), n.data) else empty(404)
        val range = Regex("bytes=([0-9]+)-([0-9]+)").matchEntire(ask.headers["Range"].orEmpty())!!.groupValues.drop(1).map { it.toInt() }
        if (ask.headers["If-Match"]?.let { it != tag(n) } == true) return empty(412)
        val head = HttpAnswer(206, mapOf("ETag" to listOf(tag(n)), "OC-FileId" to listOf(id), "Content-Range" to listOf("bytes ${range[0]}-${range[1]}/${n.data.size}")))
        val data = n.data
        content.set { val out = ask.stream!!(head)!!
        for (at in range[0]..range[1] step 65536) { out.write(data, at, minOf(65536, range[1] + 1 - at)); lost?.invoke(ask); if (slow > 0) Thread.sleep(slow) } }
        return head
    }
    private fun xml(inner: String) = HttpAnswer(207, mapOf("Content-Type" to listOf("application/xml")), """<d:multistatus xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns">$inner</d:multistatus>""".toByteArray())
    private fun escape(s: String) = s.replace("&", "&amp;").replace("<", "&lt;")
    private fun trashed(ask: HttpAsk, path: String, to: String?): HttpAnswer {
        val base = "/dav/spaces/trash-bin/$space"; val key = path.removePrefix(base).trim('/')
        if (ask.method == "PROPFIND") return xml("<d:response><d:href>$base/</d:href></d:response>" + trash.joinToString("") { g ->
            "<d:response><d:href>$base/${g.key}</d:href><d:propstat><d:prop><oc:trashbin-original-location>${escape(g.path)}</oc:trashbin-original-location><oc:trashbin-delete-timestamp>${g.at / 1000}</oc:trashbin-delete-timestamp>" +
                (if (g.node.folder) "<d:resourcetype><d:collection/></d:resourcetype>" else "<d:resourcetype/><d:getcontentlength>${g.node.data.size}</d:getcontentlength>") + "</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>" })
        val g = trash.singleOrNull { it.key == key } ?: return empty(404)
        if (ask.method == "DELETE") { trash -= g; return empty(204) }
        val names = to!!.removePrefix("/dav/spaces/$space/").split('/')
        var parent = space
        for (n in names.dropLast(1)) parent = inside(parent).singleOrNull { it.folder && it.name == n }?.id ?: return empty(409)
        if (inside(parent).any { it.name == names.last() }) return empty(412)
        trash -= g; g.node.parent = parent; nodes[g.node.id] = g.node
        return empty(201)
    }
    private fun transfer(ask: HttpAsk, path: String): HttpAnswer {
        if ("Authorization" in ask.headers) return empty(400)
        val s = sessions[path] ?: return empty(404)
        if (ask.method == "HEAD") return empty(200, "Tus-Resumable" to "1.0.0", "Upload-Length" to "${s.size}", "Upload-Offset" to "${s.data.size}")
        if (ask.headers["Upload-Offset"] != "${s.data.size}") return empty(409)
        s.data += ask.body!!
        if (s.data.size == s.size) { add(s.name, s.parent, data = s.data, id = s.id); sessions.remove(path) }
        return empty(204, "Tus-Resumable" to "1.0.0", "Upload-Offset" to "${s.data.size}", "OC-FileId" to s.id)
    }
    private fun token(ask: HttpAsk): HttpAnswer {
        val form = query(String(ask.body ?: byteArrayOf()), true)
        if (form["client_id"] != "drive-client" || expected.any { form[it.key] != it.value } || form["grant_type"] == "refresh_token" && form["refresh_token"] != refresh) return json(JSONObject().put("error", "invalid_grant"), 400)
        if (form["grant_type"] == "refresh_token") { renewals++; nonce = null; refresh = "refresh-$renewals"; access = "access.renewed-$renewals" }
        return json(JSONObject().put("access_token", access).put("token_type", "Bearer").put("expires_in", lifetime).put("refresh_token", refresh).put("id_token", idToken()))
    }
    companion object { fun offline(): Nothing = throw IOException("offline") }
}
