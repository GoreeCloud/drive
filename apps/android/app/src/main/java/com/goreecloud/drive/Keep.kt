// SPDX-License-Identifier: Apache-2.0
package com.goreecloud.drive

import java.io.File
import java.io.FileOutputStream
import java.security.MessageDigest
import org.json.JSONArray
import org.json.JSONObject

// The files that are kept on the phone: which ones, what is there already, and how each of them is doing. Nothing here
// knows Android or the screen; Flow decides when something is read or downloaded.

internal enum class State(val label: String) { Drive("Only in Drive"), Phone("On this phone"), Down("Downloading"), Up("Uploading"), Sync("Syncing"), Wait("Waiting"), Stop("Paused"), Bad("Did not work") }
/** How a file or folder is doing. part: from 0 to 1. why: what it waits for, or what went wrong. */
internal data class Badge(val state: State, val part: Float = 0f, val why: String = "", val done: Long = 0, val total: Long = 0, val files: Int = 1, val filesDone: Int = 0) {
    val moving get() = state == State.Down || state == State.Up || state == State.Sync
    val label get() = when { moving && part > 0 -> "${state.label}, ${(part * 100).toInt()} percent"; state == State.Wait && why.isNotEmpty() -> why; else -> state.label }
    companion object { val DRIVE = Badge(State.Drive) }
}
internal enum class Net { None, Metered, Free }
/** Something the person chose to keep, with everything in it. bytes: what it takes on the phone now. */
internal data class Kept(val item: Item, val space: Space, val mark: Badge, val paused: Boolean, val bytes: Long)
/** What changes whenever the content of a file, or anything in a folder, changes. */
internal val Item.edition: String get() = tag ?: "$modified-$size"
/** Where a download stopped. read: gives what is there already. */
internal class Begun(val tag: String, val read: ((ByteArray, Int) -> Unit) -> Unit)

internal class Keep(private val folder: File, private val room: () -> Long = { folder.usableSpace }) {
    private class Root(val id: String, val space: Space) {
        var paused = false
        /** Also over mobile data, until it is done. */
        var anyway = false
        var problem = ""
        /** Everything in it is known. */
        var read = false
    }
    private class Entry(var item: Item, var parent: String, var root: String) {
        /** The edition on the phone, empty while there is none. */
        var held = ""
        var heldSize = 0L
        /** The edition of a folder of which everything below is known. */
        var listed = ""
        var done = 0L
        var running = false
        var problem = ""
        var tries = 0
    }
    private val roots = LinkedHashMap<String, Root>()
    private val entries = HashMap<String, Entry>()
    private val below = HashMap<String, LinkedHashSet<String>>()
    private val files = File(folder, "files"); private val parts = File(folder, "parts"); private val index = File(folder, "index.json")
    private var owner = ""
    private var queue: ArrayDeque<String>? = null
    private var changed = false
    /** The own space and the others, for showing them without a connection. */
    var spaces: List<Space> = emptyList(); private set

    private fun key(id: String) = MessageDigest.getInstance("SHA-256").digest(id.toByteArray()).joinToString("") { "%02x".format(it) }.take(40)
    private fun place(id: String) = File(files, key(id))
    private fun target(item: Item) = File(place(item.id), localName(item.name))

    // What is on the phone ----------------------------------------------------------------

    /** Reads what was kept. What belongs to somebody else, or cannot be read, is deleted. */
    @Synchronized fun load(person: String) {
        roots.clear(); entries.clear(); below.clear(); spaces = emptyList(); queue = null; owner = person
        try {
            val o = JSONObject(index.readText())
            if (o.getString("owner") != person) throw IllegalStateException("another person")
            spaces = list(o.getJSONArray("spaces")).map(::space)
            for (r in list(o.getJSONArray("roots"))) Root(r.getString("id"), space(r.getJSONObject("space"))).let { it.paused = r.optBoolean("paused"); it.anyway = r.optBoolean("anyway"); it.problem = r.optString("problem"); it.read = r.optBoolean("read"); roots[it.id] = it }
            for (i in list(o.getJSONArray("entries"))) {
                val e = Entry(item(i), i.optString("in"), i.getString("root")); if (e.root !in roots) continue
                e.listed = i.optString("listed"); e.held = i.optString("held"); e.heldSize = i.optLong("heldSize"); e.problem = i.optString("problem")
                if (e.held.isNotEmpty() && target(e.item).let { !it.isFile || it.length() != e.heldSize }) e.held = ""
                entries[e.item.id] = e; if (e.parent.isNotEmpty()) below.getOrPut(e.parent) { LinkedHashSet() } += e.item.id
            }
        } catch (_: Exception) { roots.clear(); entries.clear(); below.clear(); spaces = emptyList(); folder.deleteRecursively() }
        // Nothing stays behind that no list knows.
        val known = entries.keys.map(::key).toSet()
        files.listFiles()?.forEach { if (it.name !in known) it.deleteRecursively() }
        parts.listFiles()?.forEach { if (it.name.substringBefore('.') !in known) it.delete() }
    }
    /** Writes the list. What was downloaded stays valid if this is interrupted; at worst it is downloaded again. */
    @Synchronized fun save() {
        if (!changed) return
        changed = false
        if (roots.isEmpty() && spaces.isEmpty()) { index.delete(); return }
        val o = JSONObject().put("owner", owner).put("spaces", JSONArray(spaces.map(::json)))
            .put("roots", JSONArray(roots.values.map { JSONObject().put("id", it.id).put("space", json(it.space)).put("paused", it.paused).put("anyway", it.anyway).put("problem", it.problem).put("read", it.read) }))
            .put("entries", JSONArray(entries.values.map { e -> json(e.item).put("in", e.parent).put("root", e.root).put("listed", e.listed).put("held", e.held).put("heldSize", e.heldSize).put("problem", e.problem) }))
        folder.mkdirs(); val next = File(folder, "index.new")
        FileOutputStream(next).use { it.write(o.toString().toByteArray()); it.fd.sync() }
        if (!next.renameTo(index)) changed = true
    }
    @Synchronized fun wipe() { roots.clear(); entries.clear(); below.clear(); spaces = emptyList(); queue = null; changed = false; folder.deleteRecursively() }
    @Synchronized fun know(list: List<Space>) { if (spaces != list) { spaces = list; changed = true } }

    val empty: Boolean @Synchronized get() = roots.isEmpty()
    @Synchronized fun isRoot(id: String) = id in roots
    /** The chosen folder that brought this along, or the thing itself. */
    @Synchronized fun rootOf(id: String): Item? = entries[id]?.let { entries[it.root]?.item }
    @Synchronized fun spaceOf(id: String): Space? = entries[id]?.let { roots[it.root]?.space }
    @Synchronized fun item(id: String): Item? = entries[id]?.item
    /** The copy on the phone. fresh: only if it is what Drive has now, as far as is known. */
    @Synchronized fun file(item: Item, fresh: Boolean): File? = entries[item.id]?.takeIf { it.held.isNotEmpty() && (!fresh || it.held == item.edition) }?.let { target(it.item) }?.takeIf { it.isFile }
    /** What was chosen, for a list without a connection. */
    @Synchronized fun tops(): List<Item> = roots.keys.mapNotNull { entries[it]?.item }
    /** Null if the folder is not kept, or was not read yet. */
    @Synchronized fun children(id: String): List<Item>? = entries[id]?.takeIf { it.item.kind == Kind.Folder && (it.listed.isNotEmpty() || roots[it.root]?.read == true) }?.let { below[id].orEmpty().mapNotNull { c -> entries[c]?.item } }
    @Synchronized fun kept(marks: Map<String, Badge>): List<Kept> {
        val bytes = HashMap<String, Long>(); for (e in entries.values) if (e.held.isNotEmpty()) bytes[e.root] = (bytes[e.root] ?: 0) + e.heldSize
        return roots.values.mapNotNull { r -> entries[r.id]?.let { Kept(it.item, r.space, marks[r.id] ?: Badge(State.Wait), r.paused, bytes[r.id] ?: 0) } }
    }

    // What the person chooses ---------------------------------------------------------------

    @Synchronized fun add(item: Item, space: Space) {
        if (item.id in roots || item.kind == Kind.Other) return
        // A folder that is kept brings it along already.
        if (entries[item.id]?.let { it.root in roots } == true) return
        roots[item.id] = Root(item.id, space); put(item.copy(path = item.path), "", roots[item.id]!!)
        queue = null; changed = true
    }
    @Synchronized fun remove(id: String) { if (roots.remove(id) != null) { drop(id); queue = null; changed = true } }
    @Synchronized fun pause(id: String, on: Boolean) { roots[id]?.let { it.paused = on; queue = null; changed = true } }
    @Synchronized fun pauseAll(on: Boolean) { for (r in roots.values) r.paused = on; queue = null; changed = true }
    @Synchronized fun trouble(id: String, why: String) { roots[id]?.let { it.problem = why; it.read = true; changed = true } }
    @Synchronized fun anyway(id: String) { roots[id]?.let { it.anyway = true; it.paused = false; queue = null; changed = true } }
    /** Tries again what did not work. */
    @Synchronized fun again(id: String) {
        val r = roots[id] ?: return
        r.problem = ""; r.read = false; r.paused = false
        for (e in entries.values) if (e.root == id) { e.problem = ""; e.tries = 0 }
        queue = null; changed = true
    }

    // Reading what Drive has ------------------------------------------------------------------

    /** The chosen things, those first of which nothing is known yet. */
    @Synchronized fun toCheck(all: Boolean): List<String> = roots.values.filter { (all || !it.read) && !it.paused }.sortedBy { it.read }.map { it.id }
    /** Reads what is in one of them now. Only folders in which something changed are read again. */
    fun check(c: DriveClient, id: String) {
        val r = synchronized(this) { roots[id] } ?: return
        val top = c.one(id)
        if (top == null || top.kind == Kind.Other) synchronized(this) {
            if (roots[id] !== r) return
            // Whoever may not open it any more keeps no copy either.
            below[id]?.toList()?.forEach(::drop); erase(id); entries[id]?.let { it.held = ""; it.listed = "" }
            r.problem = GONE; r.read = true; queue = null; changed = true; return
        }
        val lost = LinkedHashMap<String, String>()
        try {
            synchronized(this) { if (roots[id] !== r) return; put(top, "", r) }
            if (top.kind == Kind.Folder) descend(c, r, id, lost, 0)
        } catch (e: Throwable) { synchronized(this) { lost.values.forEach(::unlist) }; throw e }
        synchronized(this) {
            if (roots[id] !== r) return
            // Only now, so that what was moved inside the folder is not downloaded again.
            for ((i, p) in lost) if (entries[i]?.parent == p) drop(i)
            r.read = true; r.problem = ""; queue = null; changed = true
        }
    }
    /** True if everything below is known. */
    private fun descend(c: DriveClient, r: Root, id: String, lost: MutableMap<String, String>, depth: Int): Boolean {
        val (edition, same) = synchronized(this) { val e = entries[id] ?: return false; if (roots[r.id] !== r) return false; e.item.edition to (e.listed == e.item.edition) }
        if (same) return true
        if (depth >= MAX_DEPTH) fail("invalid", "This folder has too many folders inside each other.")
        val list = c.children(r.space.id, id).filter { it.kind != Kind.Other }
        synchronized(this) {
            if (roots[r.id] !== r) return false
            val ids = list.map { it.id }.toSet(); below[id]?.forEach { if (it !in ids) lost[it] = id }
            for (i in list) put(i, id, r)
            if (entries.size > MAX_KEPT) fail("invalid", "More than $MAX_KEPT files cannot be kept on a phone.")
        }
        var all = true
        for (i in list) if (i.kind == Kind.Folder) all = descend(c, r, i.id, lost, depth + 1) && all
        if (all) synchronized(this) { entries[id]?.takeIf { it.item.edition == edition }?.listed = edition }
        return all
    }
    private fun put(item: Item, parent: String, r: Root) {
        // Something that was chosen by itself before now comes along with its folder.
        if (item.id != r.id && roots.remove(item.id) != null) adopt(item.id, r.id)
        val e = entries[item.id]
        if (e == null) entries[item.id] = Entry(item, parent, r.id)
        else {
            val from = target(e.item); val to = target(item)
            if (e.held.isNotEmpty() && from != to && !from.renameTo(to)) { from.delete(); e.held = "" }
            if (e.item.edition != item.edition) { e.problem = ""; e.tries = 0 }
            if (e.parent != parent) below[e.parent]?.remove(item.id)
            e.item = if (parent.isEmpty() && item.path == null) item.copy(path = e.item.path) else item; e.parent = parent; e.root = r.id
        }
        if (parent.isNotEmpty()) below.getOrPut(parent) { LinkedHashSet() } += item.id
        changed = true
    }
    private fun adopt(id: String, root: String) { entries[id]?.root = root; below[id]?.forEach { adopt(it, root) } }
    private fun erase(id: String) { place(id).deleteRecursively(); File(parts, key(id)).delete(); File(parts, key(id) + ".tag").delete() }
    private fun drop(id: String) {
        below.remove(id)?.toList()?.forEach(::drop)
        entries.remove(id)?.let { below[it.parent]?.remove(id); if (it.item.kind == Kind.File) erase(id) }
    }
    /** This folder and those above it are read again. */
    private fun unlist(id: String) { var at = id; var n = 0; while (at.isNotEmpty() && n++ <= MAX_DEPTH + 1) { val e = entries[at] ?: return; e.listed = ""; at = e.parent } }

    // Downloading -----------------------------------------------------------------------------

    private fun missing(e: Entry) = e.item.kind == Kind.File && e.held != e.item.edition
    private fun may(r: Root, net: Net, wifiOnly: Boolean) = net == Net.Free || net == Net.Metered && (!wifiOnly || r.anyway)
    /** Everything is looked through again for what is still missing. */
    @Synchronized fun renew() { queue = null }
    /** The next file to download, which then counts as running. */
    @Synchronized fun next(net: Net, wifiOnly: Boolean): Item? {
        val order = roots.keys.withIndex().associate { it.value to it.index }
        val q = queue ?: ArrayDeque(entries.values.filter { missing(it) && !it.running }.sortedWith(compareBy({ order[it.root] ?: 0 }, { it.item.name })).map { it.item.id }).also { queue = it }
        while (q.isNotEmpty()) {
            val e = entries[q.removeFirst()] ?: continue; val r = roots[e.root] ?: continue
            if (!missing(e) || e.running || e.problem.isNotEmpty() || r.paused || r.problem.isNotEmpty() || !may(r, net, wifiOnly)) continue
            e.running = true; return e.item
        }
        // Mobile data was allowed for what was under way, not for ever.
        for (r in roots.values) if (r.anyway && entries.values.none { it.root == r.id && missing(it) && it.problem.isEmpty() }) { r.anyway = false; changed = true }
        return null
    }
    /** The chosen thing may not go on: paused, taken away, or no Wi-Fi any more. */
    @Synchronized fun halted(id: String, net: Net, wifiOnly: Boolean): Boolean { val r = entries[id]?.let { roots[it.root] } ?: return true; return r.paused || net != Net.None && !may(r, net, wifiOnly) }
    /**
     * Downloads one file. A new one takes the place of the old one only when it is complete. What was begun stays and is
     * continued later. False: what Drive has is not what was listed, so it has to be read again. No connection and the end
     * of the session are thrown.
     */
    fun fetch(c: DriveClient, item: Item, tell: () -> Unit = {}): Boolean {
        val part = File(parts, key(item.id)); val note = File(parts, part.name + ".tag")
        try {
            val size = item.size ?: fail("invalid", "The size of this file is not known.")
            if (size > MAX_FILE) fail("invalid", "Files over 2 GB cannot be kept on the phone.")
            parts.mkdirs()
            val begun = if (part.length() in 1 until size) try { note.readLines().takeIf { it.size == 2 && it[0] == item.edition }?.get(1) } catch (_: Exception) { null } else null
            if (begun == null) { part.delete(); note.delete() }
            if (room() < size - part.length() + SPARE) fail("storage", "There is not enough space on this phone.")
            if (size == 0L) part.writeBytes(ByteArray(0))
            else try { load(c, item, part, note, begun, tell) } catch (e: DriveFailure) { if (e.code != "stale" || begun == null) throw e; part.delete(); note.delete(); load(c, item, part, note, null, tell) }
            synchronized(this) {
                val e = entries[item.id]
                if (e == null) { part.delete(); note.delete(); return true }
                val to = target(e.item); to.parentFile!!.mkdirs()
                if (!part.renameTo(to)) fail("storage", "The file could not be saved on this phone.")
                to.parentFile!!.listFiles()?.forEach { if (it != to) it.delete() }
                note.delete(); e.held = item.edition; e.heldSize = size; e.problem = ""; e.tries = 0; changed = true
            }
            return true
        } catch (f: DriveFailure) {
            if (f.code == "network" || f.code == "session") throw f
            part.delete(); note.delete()
            synchronized(this) {
                val e = entries[item.id] ?: return true
                changed = true
                if ((f.code == "stale" || f.code == "denied") && e.tries++ < 3) { unlist(e.parent); roots[e.root]?.read = false; return false }
                e.problem = f.message.orEmpty(); return true
            }
        } catch (_: java.io.IOException) {
            synchronized(this) { entries[item.id]?.problem = "The file could not be saved on this phone."; changed = true }; return true
        } finally { synchronized(this) { entries[item.id]?.let { it.running = false; it.done = 0 } } }
    }
    private fun load(c: DriveClient, item: Item, part: File, note: File, begun: String?, tell: () -> Unit) {
        val before = begun?.let { tag -> Begun(tag) { take -> part.inputStream().use { s -> val b = ByteArray(65536); while (true) { val n = s.read(b); if (n < 0) break; take(b, n) } } } }
        FileOutputStream(part, before != null).use { out ->
            c.download(item, out, before, { tag -> note.writeText(item.edition + "\n" + tag) }) { p -> synchronized(this) { entries[item.id]?.done = p.done }; tell() }
            out.fd.sync()
        }
    }

    // How it is doing -------------------------------------------------------------------------

    private class Sum { var total = 0L; var done = 0L; var files = 0; var filesDone = 0; var running = 0; var first = 0; var bad = 0; var why = "" }
    /** For every file and folder that is kept. */
    @Synchronized fun marks(net: Net, wifiOnly: Boolean): Map<String, Badge> {
        val all = HashMap<String, Badge>(entries.size * 2); val sums = HashMap<String, Sum>()
        fun waits(r: Root) = if (net == Net.None) "Waiting for a connection" else if (!may(r, net, wifiOnly)) "Waiting for Wi-Fi" else "Waiting for its turn"
        for ((id, e) in entries) {
            if (e.item.kind != Kind.File) continue
            val r = roots[e.root] ?: continue; val size = e.item.size ?: 0; val there = !missing(e); val done = if (there) size else e.done.coerceAtMost(size)
            val part = if (size > 0) done.toFloat() / size else 0f
            all[id] = when {
                r.problem.isNotEmpty() && id == r.id -> Badge(State.Bad, why = r.problem)
                there -> Badge(State.Phone, 1f, done = size, total = size, filesDone = 1)
                e.running -> Badge(if (e.held.isEmpty()) State.Down else State.Sync, part, done = done, total = size)
                e.problem.isNotEmpty() -> Badge(State.Bad, why = e.problem, total = size)
                r.paused -> Badge(State.Stop, total = size)
                else -> Badge(State.Wait, why = waits(r), total = size)
            }
            var at = e.parent; var n = 0
            while (at.isNotEmpty() && n++ <= MAX_DEPTH) {
                val s = sums.getOrPut(at) { Sum() }; s.total += size; s.done += done; s.files++
                if (there) s.filesDone++ else { if (e.held.isEmpty()) s.first++; if (e.running) s.running++; if (e.problem.isNotEmpty() && !e.running) { s.bad++; if (s.why.isEmpty()) s.why = "${e.item.name}: ${e.problem}" } }
                at = entries[at]?.parent ?: ""
            }
        }
        for ((id, e) in entries) {
            if (e.item.kind != Kind.Folder) continue
            val r = roots[e.root] ?: continue; val s = sums[id] ?: Sum(); val part = if (s.total > 0) s.done.toFloat() / s.total else 0f
            fun mark(state: State, why: String = "") = Badge(state, part, why, s.done, s.total, s.files, s.filesDone)
            all[id] = when {
                r.problem.isNotEmpty() -> mark(State.Bad, r.problem)
                r.paused && (!r.read || s.filesDone < s.files) -> mark(State.Stop)
                // While its content is still being read, nobody knows yet what is missing.
                !r.read && e.listed != e.item.edition -> if (net == Net.None) mark(State.Wait, waits(r)) else mark(if (s.first == 0 && s.filesDone > 0) State.Sync else State.Down)
                s.filesDone == s.files -> mark(State.Phone)
                s.running > 0 -> mark(if (s.first > 0) State.Down else State.Sync)
                s.bad > 0 && s.bad == s.files - s.filesDone -> mark(State.Bad, s.why)
                else -> mark(State.Wait, waits(r))
            }
        }
        return all
    }

    // On the disk -------------------------------------------------------------------------------

    private fun list(a: JSONArray) = List(a.length()) { a.getJSONObject(it) }
    private fun json(s: Space) = JSONObject().put("id", s.id).put("name", s.name).put("root", s.root).put("personal", s.personal).put("received", s.received).put("edit", s.edit)
    private fun space(o: JSONObject) = Space(o.getString("id"), o.getString("name"), o.getString("root"), o.getBoolean("personal"), o.getBoolean("received"), o.getBoolean("edit"))
    private fun json(i: Item) = JSONObject().put("id", i.id).put("space", i.space).put("name", i.name).put("kind", i.kind.name).putOpt("size", i.size).putOpt("modified", i.modified).put("starred", i.starred).putOpt("path", i.path?.let(::JSONArray)).putOpt("by", i.by).putOpt("tag", i.tag)
    private fun item(o: JSONObject) = Item(o.getString("id"), o.getString("space"), o.getString("name"), Kind.valueOf(o.getString("kind")), if (o.has("size")) o.getLong("size") else null, if (o.has("modified")) o.getLong("modified") else null,
        o.optBoolean("starred"), o.optJSONArray("path")?.let { a -> List(a.length()) { a.getString(it) } }, o.text("by"), tag = o.text("tag"))

    companion object {
        const val GONE = "It is no longer in Drive, or no longer shared with you."
        private const val MAX_DEPTH = 64
        private const val MAX_KEPT = 50_000
        /** So much stays free on the phone. */
        private const val SPARE = 300L * 1024 * 1024
    }
}
