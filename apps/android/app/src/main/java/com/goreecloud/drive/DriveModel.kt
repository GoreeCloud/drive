// SPDX-License-Identifier: Apache-2.0
package com.goreecloud.drive

import android.app.Application
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.provider.DocumentsContract
import android.provider.OpenableColumns
import android.util.LruCache
import android.webkit.MimeTypeMap
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.content.FileProvider
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.net.URI
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.runInterruptible
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit

internal enum class Tab(val label: String, val empty: String, val hint: String) {
    Dashboard("Home", "Nothing here yet", "Files you open or change show up here. Use the plus button to add the first ones."),
    Files("Drive", "This folder is empty", "Use the plus button to add files or a folder."),
    Media("Media", "No photos, videos or music yet", "What you add shows up here a moment later."),
    Starred("Starred", "Nothing is starred yet", "Choose Star in the menu of a file or folder."),
    Menu("Menu", "", ""),
    // Not in the bar: these are opened from the menu and the settings, and lie over the place before.
    Recent("Recent", "No files yet", "Files you add or change show up here a moment later."),
    Syncing("Syncing", "", ""),
    Shared("Shared", "Nobody shares anything with you yet", "What others share with you appears here."),
    Trash("Trash", "The trash is empty", "")
}
internal val BAR = listOf(Tab.Dashboard, Tab.Files, Tab.Media, Tab.Starred, Tab.Menu)
/** What the app opens with. */
private val START = Place(Tab.Dashboard)
/** cards: what was opened or changed last. pins: null while they could not be read. */
internal data class Dash(val cards: List<Card>, val pins: List<Item>?, val lately: List<Item>)
internal data class Step(val id: String, val name: String)
/** Where somebody is. Without a space it is the list of the tab itself. */
internal data class Place(val tab: Tab, val space: Space? = null, val trail: List<Step> = emptyList())
internal enum class Phase { Starting, SignedOut, SignedIn }
/** Everything the model needs from outside, so that the screens can also be shown with made-up data. */
internal class Parts(val http: Http, val vault: Vault, val choices: Choices)

internal class DriveModel(app: Application) : AndroidViewModel(app) {
    companion object { var parts: (Context) -> Parts = { Parts(OkHttp(), KeystoreVault(it), Choices(it)) } }
    private val outside = parts(app)
    private val signIn = SignIn(outside.http)
    val flow = (app as DriveApplication).flow
    val player = (app as DriveApplication).player
    val choices = outside.choices

    var phase by mutableStateOf(Phase.Starting); private set
    var server by mutableStateOf(choices.server)
    var signInText by mutableStateOf(""); private set
    var signingIn by mutableStateOf(false); private set
    var person by mutableStateOf(""); private set
    var home by mutableStateOf<Space?>(null); private set
    var places by mutableStateOf(listOf(START)); private set
    val place get() = places.last()
    var items by mutableStateOf<List<Item>>(emptyList()); private set
    var trash by mutableStateOf<List<Trashed>>(emptyList()); private set
    /** What went wrong while the list was read. */
    var problem by mutableStateOf(""); private set
    var loading by mutableStateOf(false); private set
    var ready by mutableStateOf(false); private set
    /** A change is under way; the text says which. */
    var working by mutableStateOf(""); private set
    var message by mutableStateOf<Pair<String, Boolean>?>(null)
    /** How the open list is ordered. onlyHere: this folder has an order of its own. */
    var sorting by mutableStateOf(choices.sorting); private set
    var onlyHere by mutableStateOf(false); private set
    var show by mutableStateOf(Show.All)
    /** Colors and signs of folders, as far as they are known. */
    var looks by mutableStateOf<Map<String, FolderLook>>(emptyMap()); private set
    var dash by mutableStateOf<Dash?>(null); private set
    /** The folders at the top of Drive, for choosing what is pinned. */
    var topFolders by mutableStateOf<List<Item>?>(null); private set
    var trashDays by mutableStateOf<Int?>(null); private set
    private var looking: Job? = null
    var found by mutableStateOf<Pair<List<Item>, Boolean>?>(null); private set
    var moving by mutableStateOf<List<Item>>(emptyList())
    /** What is chosen in the open list, by identity. */
    var chosen by mutableStateOf<Set<String>>(emptySet()); private set
    val chosenItems: List<Item> get() = shown.filter { it.id in chosen }
    var view by mutableStateOf(choices.view); private set
    var media by mutableStateOf<MediaLists?>(null); private set
    var mediaPart by mutableStateOf(MediaPart.Timeline)
    val transfers get() = flow.transfers
    /** There is no connection, and what is kept on the phone is shown. */
    var offline by mutableStateOf(false); private set
    /** Android should be asked whether Drive may show how far files are. */
    var wantNotices by mutableStateOf(false)
    /** The photos and videos that can be looked through, and the one that is shown. Empty: none. */
    var viewing by mutableStateOf<List<Item>>(emptyList()); private set
    var viewed = ""
    /** The video that plays. */
    var deck by mutableStateOf<Deck?>(null)
    var opened by mutableStateOf<Intent?>(null)
    var guide by mutableStateOf(choices.guide); private set
    var tips by mutableStateOf(choices.tips); private set
    /** The work under way may be stopped without leaving anything half done. */
    var canStop by mutableStateOf(false); private set

    /** The item whose details lie over the list. */
    var details by mutableStateOf<Item?>(null); private set
    /** The page with which the details open: "facts", "reasons" or "share". */
    var detailsAt = "facts"; private set
    /** Who was given something on the open page of sharing. */
    var sharedWith by mutableStateOf<Set<String>>(emptySet()); private set
    var access by mutableStateOf<Access?>(null); private set
    var accessProblem by mutableStateOf(""); private set
    /** Earlier contents of that file, once they are read. */
    var versions by mutableStateOf<List<Version>?>(null); private set
    var versionsFailed by mutableStateOf(false); private set
    var versionDays by mutableStateOf<Int?>(null); private set
    /** Who was found by name. Null before the first search. */
    var people by mutableStateOf<List<Person>?>(null); private set
    private var versionsHidden by mutableStateOf(false)
    private var explaining: Job? = null

    private var spaces: List<Space> = emptyList()
    private var client: DriveClient? = null
    private var tokens: Tokens? = null
    private var reading: Job? = null
    private var work: Job? = null
    private var readAt = 0L
    private val pictures = object : LruCache<String, Bitmap>((Runtime.getRuntime().maxMemory() / 8).toInt().coerceIn(16 * 1024 * 1024, 96 * 1024 * 1024)) { override fun sizeOf(key: String, value: Bitmap) = value.byteCount }
    private val pictureGate = Semaphore(4)

    init {
        clearCopies()
        flow.ended = { if (phase == Phase.SignedIn) leave(it) }; flow.landed = { if (folder()?.second == it) reload() }
        viewModelScope.launch {
            val account = io { outside.vault.account() }
            if (account == null) phase = Phase.SignedOut else enter(null, account)
        }
    }
    fun guideAt(step: Int) { guide = step; choices.guide = step }
    fun guideDone() = guideAt(GUIDE_STEPS + 1)
    fun tipSeen(tip: Tip) { if (tip !in tips) { tips = tips + tip; choices.tips = tips } }
    fun tipsDone() { tips = Tip.entries.toSet(); choices.tips = tips }
    fun tipsAgain() { tips = emptySet(); choices.tips = tips }
    /** The person comes back to Drive. */
    fun resume() { if (phase == Phase.SignedIn) flow.look(System.currentTimeMillis() - flow.checkedAt > 300_000); if (phase == Phase.SignedIn && ready && !loading && working.isEmpty() && (offline || System.currentTimeMillis() - readAt > 60_000)) reload() }
    private suspend fun <T> io(block: () -> T): T = runInterruptible(Dispatchers.IO) { block() }
    private fun copies() = File(getApplication<Application>().cacheDir, "open")
    private fun clearCopies() { viewModelScope.launch { io { copies().deleteRecursively() } } }

    // Sign-in ---------------------------------------------------------------------------

    /** Calls open with the address of the provider's page. */
    fun startSignIn(open: (String) -> Boolean) {
        if (signingIn) return
        signingIn = true; signInText = ""
        viewModelScope.launch {
            try {
                val (address, origin) = io {
                    val origin = serverOrigin(server)
                    val (address, pending) = signIn.begin(signIn.discover(origin))
                    outside.vault.keep(pending); address to origin
                }
                choices.server = origin.toString().removePrefix("https://"); server = choices.server
                if (!open(address)) signInText = "No browser was found on this phone."
            } catch (e: DriveFailure) { signInText = e.message.orEmpty() }
            finally { signingIn = false }
        }
    }
    fun finishSignIn(answer: String) {
        if (phase == Phase.SignedIn || signingIn) return
        signingIn = true; signInText = ""
        viewModelScope.launch {
            try {
                val (provider, account) = io {
                    // Taken away before use: neither a repeated nor a foreign answer can be completed.
                    val pending = outside.vault.pending(); outside.vault.keep(null as PendingSignIn?)
                    if (pending == null) fail("refused", "This sign-in was not started here or has expired. Sign in again.")
                    val provider = signIn.discover(URI(pending.origin))
                    provider to signIn.complete(provider, pending, answer).also { outside.vault.keep(it) }
                }
                enter(provider, account)
            } catch (e: DriveFailure) { signInText = e.message.orEmpty(); phase = Phase.SignedOut }
            finally { signingIn = false }
        }
    }
    private fun enter(provider: Provider?, account: Account) {
        val open = flow.join(outside, provider, account)
        tokens = open.tokens; client = open.client; person = account.name
        places = listOf(START); phase = Phase.SignedIn; reload()
    }
    /** The person's own choice also ends the session at the provider. */
    fun signOut() = leave("You are signed out.", true)
    private fun leave(why: String, chosen: Boolean = false) {
        reading?.cancel(); if (canStop) work?.cancel(); player.stop(); closeViewer(); flow.leave(chosen); offline = false
        val ended = tokens; ended?.end(); tokens = null; client = null
        viewModelScope.launch {
            val done = io { val wipe = { outside.vault.keep(null as Account?) }; if (ended == null) { wipe(); true } else if (chosen) ended.revoke(wipe) else { ended.forget(wipe); true } }
            if (!done && phase == Phase.SignedOut && signInText == why) signInText = "You are signed out on this phone. Drive was not reachable, so the session ends on the server by itself later."
        }
        items = emptyList(); trash = emptyList(); spaces = emptyList(); home = null; places = listOf(START); found = null; looking?.cancel(); looks = emptyMap(); dash = null; media = null; mediaPart = MediaPart.Timeline; topFolders = null; choices.forget(); show = Show.All; moving = emptyList(); this.chosen = emptySet(); opened = null; closeDetails()
        message = null; working = ""; loading = false; ready = false; problem = ""; person = ""
        pictures.evictAll(); clearCopies(); signInText = why; phase = Phase.SignedOut
    }

    // Reading ---------------------------------------------------------------------------

    private fun show(next: List<Place>) {
        closeDetails(); places = next; items = emptyList(); trash = emptyList(); found = null; show = Show.All; chosen = emptySet()
        // Home, Media and the menu show what they had, while they are read again.
        ready = next.last().let { it == START && dash != null || it == Place(Tab.Media) && media != null || it.tab == Tab.Menu && home != null }
        if (next.last().tab == Tab.Syncing) ready = true
        val own = next.last().trail.lastOrNull()?.let { choices.sortingOf(it.id) }; onlyHere = own != null; sorting = own ?: choices.sorting
        reload()
    }
    fun openTrash() = also(Tab.Trash)
    /** Opens a list of the menu or the settings over the present place. */
    fun also(tab: Tab) { if (place.tab != tab) { moving = emptyList(); show(places + Place(tab)) } }
    fun select(tab: Tab) { if (tab != Tab.Files) moving = emptyList(); show(listOf(Place(tab))) }
    fun openAlbum(album: Album) { spaces.find { it.id == album.space }?.let { goTo(it, album.path) } }

    // Choosing several --------------------------------------------------------------------

    fun choose(item: Item) { if (item.kind != Kind.Other) chosen = if (item.id in chosen) chosen - item.id else chosen + item.id }
    fun chooseAll() { chosen = shown.filter { it.kind != Kind.Other }.map { it.id }.toSet() }
    fun chooseNone() { chosen = emptySet() }
    fun seeAs(next: View) { view = next; choices.view = next }

    fun enter(item: Item, fromSearch: Boolean = false) {
        val here = place
        when {
            item.kind != Kind.Folder -> return
            offline && here.trail.size <= 1 && flow.spaceOf(item.id) != null -> show(places + Place(here.tab, flow.spaceOf(item.id), here.trail + Step(item.id, item.name)))
            here.space != null && fromSearch -> goTo(here.space, item.path.orEmpty() + item.name, here.trail)
            here.space != null -> show(places + here.copy(trail = here.trail + Step(item.id, item.name)))
            here.tab == Tab.Shared -> spaceOf(item)?.let { s -> show(places + Place(here.tab, s, listOf(Step(item.id, item.name)))) }
            else -> spaces.find { it.id == item.space }?.let { s -> goTo(s, item.path.orEmpty() + item.name) }
        }
    }
    private var sharedSpaces: Map<String, Space> = emptyMap()
    private fun spaceOf(item: Item): Space? = sharedSpaces[item.id]
    /** Opens a folder of another list at its place in Drive. */
    private fun goTo(space: Space, names: List<String>, start: List<Step> = listOf(Step(space.root, rootName(space)))) = launchWork("Opening…", true) { c ->
        val here = places
        val trail = io { c.findPath(space.copy(root = start.last().id), names) }
        if (places === here) show(places + Place(place.tab, space, start + trail.map { Step(it.id, it.name) }))
        null
    }
    fun closeSearch() { found = null; chosen = emptySet(); if (canStop) stop() }
    fun showInFolder(item: Item) { spaces.find { it.id == item.space }?.let { goTo(it, item.path.orEmpty()) } }
    private fun rootName(space: Space) = if (space.personal) "Drive" else space.name
    /** False if there is nothing to go back to. */
    fun back(): Boolean {
        if (chosen.isNotEmpty()) { chosen = emptySet(); return true }
        if (found != null) { found = null; return true }
        if (places.size > 1) { show(places.dropLast(1)); return true }
        if (place.tab != START.tab) { select(START.tab); return true }
        return false
    }
    private fun arranged(list: List<Item>) = if (place.tab == Tab.Recent && place.space == null) list else arrange(list, sorting, looks, if (sorting.order == Order.Opened) choices.opened else emptyMap())
    val canSort: Boolean get() = place.space != null || place.tab in listOf(Tab.Files, Tab.Starred, Tab.Shared)
    /** What is open now, with the part that is not wanted left out. */
    val shown: List<Item> get() = (found?.first ?: items).let { l -> if (show == Show.All) l else l.filter(show::fits) }
    fun sortBy(next: Sorting, only: Boolean = onlyHere) {
        val folder = place.takeIf { it.space != null }?.trail?.last()?.id
        if (folder != null && only) choices.sortOnly(folder, next) else { if (folder != null) choices.sortOnly(folder, null); choices.sorting = next }
        sorting = next; onlyHere = only && folder != null; items = arranged(items); found = found?.let { arranged(it.first) to it.second }
    }
    /** Read after the list, so that nobody waits for it. */
    private fun readLooks(c: DriveClient, here: Place, list: List<Item>) {
        looking?.cancel()
        val folders = list.filter { it.kind == Kind.Folder }; if (folders.isEmpty()) return
        looking = viewModelScope.launch {
            try {
                val seen = io { if (here.space != null) c.looks(here.space.id, here.trail.last().id) else folders.take(60).associate { f -> f.id to try { c.look(f.id) } catch (e: DriveFailure) { if (e.code == "session") throw e; FolderLook.NONE } } }
                looks = looks + seen
                if (sorting.order == Order.Color && place == here) items = arranged(items)
            } catch (e: DriveFailure) { if (e.code == "session") leave(e.message.orEmpty()) }
        }
    }
    private fun readDash(c: DriveClient, own: Space): Pair<Dash, Map<String, FolderLook>> {
        fun <T> orNull(run: () -> T): T? = try { run() } catch (e: DriveFailure) { if (e.code == "session") throw e; null }
        val recent = c.recent(spaces); val opened = choices.opened
        // What was opened but not changed lately is not in the list of the server.
        val before = opened.entries.sortedByDescending { it.value }.take(6).map { it.key }.filter { id -> recent.none { it.id == id } && spaces.any { id.startsWith(it.id + "!") } }.mapNotNull { orNull { c.one(it) } }
        val pins = orNull { c.pins(own.id).mapNotNull { orNull { c.one(it) } }.filter { it.kind == Kind.Folder } }
        val seen = pins.orEmpty().associate { it.id to (orNull { c.look(it.id) } ?: FolderLook.NONE) }
        val cards = pickUp(recent + before, opened); val there = cards.map { it.item.id }.toSet()
        return Dash(cards, pins, recent.filter { it.id !in there }.take(5)) to seen
    }
    fun openPins() {
        val c = client ?: return; val own = home ?: return; topFolders = null
        viewModelScope.launch {
            try {
                val list = io { c.children(own.id, own.root) }.filter { it.kind == Kind.Folder }; val seen = io { c.looks(own.id, own.root) }; looks = looks + seen
                // A pinned folder further down stays in the list, so that it can be taken off.
                topFolders = arrange(list, Sorting()) + dash?.pins.orEmpty().filter { p -> list.none { it.id == p.id } }
            } catch (e: DriveFailure) { if (e.code == "session") leave(e.message.orEmpty()) else topFolders = emptyList() }
        }
    }
    fun savePins(ids: List<String>) = launchWork("Saving…") { c -> io { c.setPins(home!!.id, ids) }; reload(); "Saved: your pinned folders" }
    fun canPin(item: Item) = item.kind == Kind.Folder && home?.let { it.personal && item.space == it.id } == true
    fun pinned(item: Item) = dash?.pins?.any { it.id == item.id } == true
    fun pin(item: Item) = launchWork("Saving…") { c ->
        // What the server keeps counts, not what this phone saw last.
        val on = io { val now = c.pins(home!!.id); val add = item.id !in now; c.setPins(home!!.id, if (add) now + item.id else now - item.id); add }
        dash = dash?.let { d -> d.copy(pins = if (on) d.pins.orEmpty().filter { it.id != item.id } + item else d.pins?.filter { it.id != item.id }) }
        if (place.tab == Tab.Dashboard && place.space == null) reload()
        if (on) "On Home: ${item.name}" else "Off Home: ${item.name}"
    }
    fun canLook(item: Item) = canChange(item) && item.kind == Kind.Folder
    fun setLook(item: Item, look: FolderLook) {
        if ((looks[item.id] ?: FolderLook.NONE) == look) return
        launchWork("Saving the look…") { c -> io { c.setLook(item, look) }; looks = looks + (item.id to look); if (sorting.order == Order.Color) items = arranged(items); "Saved: the look of ${item.name}" }
    }
    fun reload() {
        val c = client ?: return
        reading?.cancel(); loading = true; problem = ""
        val wanted = place
        if (wanted.tab == Tab.Syncing) { loading = false; ready = true; flow.look(); return }
        reading = viewModelScope.launch {
            flow.ready()
            if (flow.net == Net.None && showKept(wanted)) { loading = false; return@launch }
            try {
                if (home == null || wanted.tab in listOf(Tab.Files, Tab.Dashboard, Tab.Media, Tab.Menu) && wanted.space == null) {
                    spaces = io { c.spaces() }; flow.know(spaces)
                    home = spaces.find { it.personal } ?: spaces.firstOrNull() ?: fail("denied", "This account has no space in Drive.")
                }
                val start = home!!
                val here = if (wanted.tab == Tab.Files && wanted.space == null) Place(Tab.Files, start, listOf(Step(start.root, rootName(start)))) else wanted
                if (here != wanted) { places = places.dropLast(1) + here; choices.sortingOf(start.root)?.let { onlyHere = true; sorting = it } }
                if (here.tab == Tab.Trash) { trash = io { c.trash(start.id) }; if (trashDays == null) trashDays = io { c.trashDays() } }
                else if (here == START) {
                    val (now, seen) = io { readDash(c, start) }
                    looks = looks + seen; dash = now; items = (now.cards.map { it.item } + now.lately + now.pins.orEmpty()).distinctBy { it.id }
                } else if (here.tab == Tab.Media && here.space == null) {
                    val now = io { c.media(spaces) }; media = now; items = now.seen + now.audio
                } else if (here.tab != Tab.Menu) {
                    val list = io {
                        when {
                            here.space != null -> c.children(here.space.id, here.trail.last().id)
                            here.tab == Tab.Recent -> c.recent(spaces)
                            here.tab == Tab.Starred -> c.starred(spaces)
                            else -> c.received().also { l -> sharedSpaces = l.associate { it.first.id to it.second } }.map { it.first }
                        }
                    }
                    items = arranged(list); readLooks(c, here, list); flow.seen(list)
                }
                ready = true; offline = false; readAt = System.currentTimeMillis()
                if (chosen.isNotEmpty() && found == null) chosen = chosen.intersect(items.map { it.id }.toSet())
                // What was changed is shown as it is now. What went away takes its page along.
                details?.takeIf { found == null && place == here }?.let { d ->
                    val now = items.find { it.id == d.id }
                    if (now == null) closeDetails() else { details = now; if (now.modified != d.modified || now.name != d.name) showDetails(now) }
                }
            } catch (e: DriveFailure) { if (e.code == "session") leave(e.message.orEmpty()) else if (e.code != "network" || !showKept(wanted)) problem = e.message.orEmpty() }
            loading = false
        }
    }
    /** Without a connection: what is kept on the phone, as far as it belongs to this place. */
    private fun showKept(wanted: Place): Boolean {
        if (flow.nothing) return false
        val own = home ?: flow.spaces.let { l -> l.find { it.personal } ?: l.firstOrNull() } ?: return false
        val top = wanted.tab == Tab.Files && (wanted.space == null || wanted.trail.size <= 1)
        val list = if (top) flow.tops() else flow.children(wanted.trail.lastOrNull()?.id ?: return false) ?: return false
        home = own; if (spaces.isEmpty()) spaces = flow.spaces
        if (top && wanted.space == null) places = places.dropLast(1) + Place(Tab.Files, own, listOf(Step(own.root, rootName(own))))
        items = arranged(list); ready = true; offline = true; return true
    }

    // Files on the phone ----------------------------------------------------------------------

    fun badge(item: Item): Badge = flow.marks[item.id] ?: Badge.DRIVE
    private fun spaceFor(item: Item): Space? = place.space?.takeIf { it.id == item.space } ?: spaces.find { it.id == item.space } ?: sharedSpaces[item.id]
    /** Not if a folder that is kept brings it along. */
    fun canKeep(item: Item) = item.kind != Kind.Other && item.version == null && spaceFor(item) != null && flow.rootOf(item) == null
    fun isKept(item: Item) = flow.isRoot(item)
    fun keepOffline(list: List<Item>) {
        val all = list.filter(::canKeep).mapNotNull { i -> spaceFor(i)?.let { i to it } }; chosen = emptySet(); if (all.isEmpty()) return
        flow.add(all); notices()
        val what = if (all.size == 1) "“${all[0].first.name}”" else "${all.size} items"; val one = all.size == 1
        message = when { flow.net == Net.None -> "$what ${if (one) "comes" else "come"} to this phone when there is a connection."; flow.net == Net.Metered && flow.wifiOnly -> "$what ${if (one) "comes" else "come"} to this phone when there is Wi-Fi."
            else -> "$what ${if (one) "is" else "are"} on the way to this phone." } to false
    }
    fun onlineOnly(list: List<Item>) { chosen = emptySet(); flow.remove(list.filter(::isKept).map { it.id }); message = (if (list.size == 1) "“${list[0].name}” is only in Drive now." else "${list.size} items are only in Drive now.") to false }
    private fun notices() { if (android.os.Build.VERSION.SDK_INT >= 33 && !choices.askedNotices) wantNotices = true }
    /** Uploads to the open folder that are not done. */
    val arriving: List<Transfer> get() = if (place.space == null || found != null) emptyList() else place.trail.last().id.let { f -> transfers.filter { it.up && it.folder == f && (it.open || it.failed) } }
    fun search(text: String) {
        // Where no folder is open, everything in Drive is searched.
        val here = place; val space = here.space ?: home ?: return
        if (text.isBlank()) return
        launchWork("Searching…", true) { c ->
            val result = io { c.search(space.id, here.trail.lastOrNull()?.id ?: space.root, text) }
            if (place == here) { show = Show.All; chosen = emptySet(); found = arrange(result.first, sorting, looks) to result.second }
            null
        }
    }
    // Details ---------------------------------------------------------------------------

    fun showDetails(item: Item, at: String = "facts") {
        if (details?.id != item.id) detailsAt = at
        details = item; versions = null; versionsFailed = false; versionsHidden = false; access = null; explain(item)
        val c = client ?: return
        if (canListVersions(item)) viewModelScope.launch {
            var failed = false
            val list = try { io { c.earlier(item) } } catch (e: DriveFailure) { if (e.code == "session") { leave(e.message.orEmpty()); return@launch }; failed = true; null }
            if (details?.id == item.id) { versions = list; versionsFailed = failed; versionsHidden = list == null && !failed }
            if (versionDays == null) versionDays = io { c.versionDays() }
        }
    }
    fun closeDetails() { details = null; explaining?.cancel(); access = null; accessProblem = ""; versions = null; people = null }
    private fun own(item: Item) = item.by == null && place.space?.received != true && spaces.any { it.id == item.space }
    fun canExplain(item: Item) = own(item) && item.kind != Kind.Other
    fun canListVersions(item: Item) = own(item) && item.kind == Kind.File && !versionsHidden
    fun whereIs(item: Item): List<String>? = when {
        item.by != null -> null
        found != null -> place.trail.map { it.name }.ifEmpty { listOf("Drive") } + item.path.orEmpty()
        place.space != null -> place.trail.map { it.name }
        else -> spaces.find { it.id == item.space }?.let { listOf(rootName(it)) + item.path.orEmpty() }
    }
    /** Reads the rights of the item and of every folder above it. */
    fun explain(item: Item) {
        val c = client ?: return
        explaining?.cancel(); access = null; accessProblem = ""
        if (!canExplain(item)) return
        val trail = place.trail.takeIf { place.space != null && found == null }?.drop(1)
        val members = spaces.find { it.id == item.space }?.takeIf { !it.personal }?.name
        explaining = viewModelScope.launch {
            try {
                val app = getApplication<Application>()
                access = io {
                    val above = trail ?: c.wayTo(item.space, item.id)
                    if (above.size > 32) fail("invalid", "This is too deep in other folders to show.")
                    explainAccess(item, c.rights(item.space, item.id), above.map { it to c.rights(item.space, it.id) }, members) { dayText(app, it) }
                }
            } catch (e: DriveFailure) { if (e.code == "session") leave(e.message.orEmpty()) else accessProblem = if (e.code == "network") "This could not be read. Try again." else e.message.orEmpty() }
        }
    }
    fun stopSharing(item: Item, person: Reach, way: Way) = launchWork("Stopping…") { c ->
        // Also after a failure: the server knows what is true now.
        try { io { c.revoke(item.space, way.place, way.permission) } } finally { if (details?.id == item.id) explain(item) }
        stopQuestion(person, way)
    }

    private var peopleAsked = 0
    fun clearPeople() { peopleAsked++; people = null; sharedWith = emptySet() }
    fun findPeople(text: String) { val asked = peopleAsked; launchWork("Searching…", true) { c -> people = null; val found = io { c.findPeople(text) }; if (peopleAsked == asked) people = found; null } }
    fun shareWith(items: List<Item>, person: Person, edit: Boolean) = launchWork("Sharing…") { c ->
        val can = "${person.name} can ${if (edit) "change" else "open"}"; var given = 0
        try {
            forMany(items, { io { c.grant(it, person.id, edit) } }) { given++; if (items.size > 1) working = "Sharing $given of ${items.size}…" }
                ?.let { throw if (items.size == 1 || it.code == "session") it else DriveFailure("incomplete", "$can $given of ${items.size} now. ${it.message}") }
        } finally { details?.takeIf { d -> items.any { it.id == d.id } }?.let(::explain) }
        sharedWith = sharedWith + person.id
        if (items.size == 1) "$can it now." else "$can all ${items.size} now."
    }
    fun restoreVersion(item: Item, version: Version) = launchWork("Restoring…") { c ->
        try { io { c.restoreVersion(item, version) } } finally { if (details?.id == item.id) showDetails(item) }
        reload(); "Restored. What the file had before is kept."
    }

    suspend fun picture(item: Item, pixels: Int = 160, whole: Boolean = false): Bitmap? {
        val c = client ?: return null
        val key = item.id + "@" + item.modified + "@" + pixels + if (whole) " whole" else ""
        pictures.get(key)?.let { return it }
        return try {
            pictureGate.withPermit {
                if (flow.net == Net.None) return local(item, pixels)?.also { pictures.put(key, it) }
                val bytes = io { c.picture(item, pixels, whole) } ?: return null
                io {
                    val size = BitmapFactory.Options().apply { inJustDecodeBounds = true }.also { BitmapFactory.decodeByteArray(bytes, 0, bytes.size, it) }
                    if (size.outWidth !in 1..4096 || size.outHeight !in 1..4096) null else BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
                }?.also { pictures.put(key, it) }
            }
        } catch (_: DriveFailure) { local(item, pixels)?.also { pictures.put(key, it) } }
    }
    /** A small picture made from the copy on the phone. */
    private suspend fun local(item: Item, pixels: Int): Bitmap? {
        val file = flow.file(item, false) ?: return null
        if (android.os.Build.VERSION.SDK_INT < 28 || fileType(item.name, false) != FileType.Image) return null
        return try { io { android.graphics.ImageDecoder.decodeBitmap(android.graphics.ImageDecoder.createSource(file)) { d, info, _ ->
            val by = (minOf(info.size.width, info.size.height) / pixels).coerceAtLeast(1); d.setTargetSampleSize(by); d.allocator = android.graphics.ImageDecoder.ALLOCATOR_SOFTWARE } } } catch (_: IOException) { null }
    }

    // Changes ---------------------------------------------------------------------------

    fun stop() { if (canStop) work?.cancel() }
    private fun launchWork(text: String, stoppable: Boolean = false, action: suspend (DriveClient) -> String?) {
        val c = client ?: return
        if (working.isNotEmpty()) return
        working = text; canStop = stoppable; message = null
        work = viewModelScope.launch {
            try { action(c)?.let { message = it to false } }
            catch (e: DriveFailure) {
                if (e.code == "session") leave(e.message.orEmpty()) else { message = e.message.orEmpty() to true; if (e.code in setOf("uncertain", "conflict", "denied", "stale")) reload() }
            } finally { working = ""; canStop = false }
        }
    }
    /** On Home, what is new goes to the top of Drive. */
    private val atStart get() = place == START
    private fun folder(): Pair<String, String>? = place.let { p -> p.space?.let { it.id to p.trail.last().id } ?: home?.takeIf { atStart }?.let { it.id to it.root } }
    /** A share says whether it may be changed; the server decides anyway. */
    val canAdd: Boolean get() = !offline && (place.space?.edit == true || atStart && home != null)
    fun canChange(item: Item): Boolean = place.space != null && canAdd && found == null && item.kind != Kind.Other
    fun canStar(item: Item): Boolean = !offline && place.space?.received != true && place.tab != Tab.Shared && item.kind != Kind.Other

    fun createFolder(name: String) = folder()?.let { (space, parent) -> launchWork("Creating the folder…") { c -> val made = io { c.createFolder(space, parent, name) }; reload(); (if (atStart) "Folder created in Drive: " else "Folder created: ") + made.name } }
    fun rename(item: Item, name: String) = folder()?.let { (_, parent) -> launchWork("Renaming…") { c -> io { c.place(item, parent, name) }; reload(); "Renamed: ${name.trim()}" } }
    fun remove(item: Item) = folder()?.let { (_, parent) -> launchWork("Moving to the trash…") { c -> io { c.remove(item, parent) }; reload()
        if (place.space?.received == true) "Moved to the trash of ${place.space?.name}: ${item.name}" else "Moved to the trash: ${item.name}" } }
    fun removeAll(list: List<Item>) = launchWork("Moving to the trash…", true) { c ->
        inTurn(c, list, "Moving to the trash", "moved to the trash", { io { c.removeOne(it) } }) { i -> items = items.filter { it.id != i.id }; chosen = chosen - i.id }
        chosen = emptySet(); "${list.size} items moved to the trash."
    }
    fun moveHere() {
        val list = moving.ifEmpty { return }; val (_, parent) = folder() ?: return
        if (list.size == 1) launchWork("Moving…") { c -> io { c.place(list[0], parent) }; moving = emptyList(); reload(); "Moved here: ${list[0].name}" }
        else launchWork("Moving…", true) { c -> inTurn(c, list, "Moving", "moved", { io { c.moveOne(it, parent) } }) { i -> moving = moving.filter { it.id != i.id } }; moving = emptyList(); "${list.size} items moved here." }
    }
    val canMoveHere: Boolean get() = moving.isNotEmpty() && ready && canAdd && moving.all { m -> place.space?.id == m.space && place.trail.none { it.id == m.id } && items.none { it.id == m.id } }
    fun starAll(list: List<Item>, on: Boolean) = launchWork(if (on) "Setting the stars…" else "Removing the stars…", list.size > 1) { c ->
        inTurn(c, list, if (on) "Setting stars" else "Removing stars", if (on) "starred" else "without a star", { io { c.star(it, on) } }, again = false) { i ->
            items = if (!on && place.tab == Tab.Starred && place.space == null) items.filter { it.id != i.id } else items.map { if (it.id == i.id) it.copy(starred = on) else it }; found = found?.let { f -> f.first.map { if (it.id == i.id) it.copy(starred = on) else it } to f.second } }
        chosen = emptySet(); if (list.size == 1) (if (on) "Starred: " else "Star removed: ") + list[0].name else "${list.size} items " + if (on) "starred." else "without a star now."
    }
    /** Does one thing with each of them, several at once, and says how far it is. Each goes from the list as soon as the server has
     *  answered, so that much work never looks like none. again: the list is read afterwards, also when it was stopped or failed. */
    private suspend fun <T> inTurn(c: DriveClient, all: List<T>, doing: String, did: String, act: suspend (T) -> Unit, again: Boolean = true, done: (T) -> Unit) {
        var count = 0
        val said = { "$count of ${all.size} $did." }
        try {
            val problem = forMany(all, act) { one -> count++; if (client === c) { done(one); if (all.size > 1 && canStop) working = "$doing $count of ${all.size}…" } }
            if (problem?.code == "session") throw problem
            if (again) reload()
            if (problem != null) throw DriveFailure("incomplete", if (all.size == 1) problem.message.orEmpty() else said() + " " + problem.message)
        } catch (e: CancellationException) {
            if (client === c) { if (again) reload(); message = "Stopped. " + said() to false }
            throw e
        }
    }
    fun star(item: Item) = launchWork(if (item.starred) "Removing the star…" else "Setting the star…") { c ->
        io { c.star(item, !item.starred) }
        // The search of the server learns about it a moment later.
        items = if (place.tab == Tab.Starred && place.space == null && item.starred) items.filter { it.id != item.id } else items.map { if (it.id == item.id) it.copy(starred = !item.starred) else it }
        details?.takeIf { it.id == item.id }?.let { details = it.copy(starred = !item.starred) }
        viewing = viewing.map { if (it.id == item.id) it.copy(starred = !item.starred) else it }
        if (item.starred) "Star removed: ${item.name}" else "Starred: ${item.name}"
    }
    fun restore(entry: Trashed) = launchWork("Restoring…") { c -> io { c.restore(home!!.id, entry) }; reload(); "Restored: ${entry.name}" }
    fun purge(entries: List<Trashed>) = launchWork("Deleting…", entries.size > 1) { c ->
        val space = home!!.id
        inTurn(c, entries, "Deleting", "deleted forever", { io { c.purge(space, it) } }) { e -> trash = trash.filter { it.key != e.key } }
        if (entries.size == 1) "Deleted forever: ${entries[0].name}" else "${entries.size} items deleted forever."
    }

    // Transfers -------------------------------------------------------------------------

    fun clearTransfers() = flow.clearDone()
    fun upload(uris: List<Uri>) {
        if (uris.isEmpty()) return
        // Android may have closed Drive while files were being chosen.
        val (space, parent) = folder() ?: run { message = "Drive was closed in the meantime. Open the folder and choose the files again." to true; return }
        val resolver = getApplication<Application>().contentResolver
        if (uris.size > 200) message = "Only the first 200 files are uploaded. Choose the others afterwards." to true
        for (uri in uris.take(200)) {
            val (name, size) = resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { q ->
                if (q.moveToFirst()) (if (q.isNull(0)) null else q.getString(0)) to (if (q.isNull(1)) -1 else q.getLong(1)) else null
            } ?: (null to -1L)
            // Drive may be closed before it is this file's turn.
            val lasting = try { resolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION); true } catch (_: SecurityException) { false }
            flow.transfer(Transfer(name ?: "File", true, parent, size), { if (lasting) try { resolver.releasePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION) } catch (_: SecurityException) { } }) { c, tell ->
                if (name == null || size < 0) fail("invalid", "The app that holds this file does not tell its name or size. Save it on the phone first.")
                c.upload(space, parent, name, size, { from -> open(resolver.openInputStream(uri), from) }, tell)
            }
        }
        notices()
    }
    private fun open(stream: InputStream?, from: Long): InputStream {
        val s = stream ?: throw IOException("no stream")
        var left = from
        while (left > 0) { val n = s.skip(left); if (n <= 0) { if (s.read() < 0) throw IOException("shorter"); left-- } else left -= n }
        return s
    }
    var saving: Item? = null
    fun saveTo(target: Uri?) {
        val item = saving; saving = null
        if (target == null) return
        if (item != null) { save(item, target); return }
        try { DocumentsContract.deleteDocument(getApplication<Application>().contentResolver, target) } catch (_: Exception) {}
        message = "Drive was closed in the meantime. Choose Save to phone again." to true
    }
    private fun save(item: Item, target: Uri) = flow.transfer(Transfer(item.name, false, size = item.size ?: -1)) { c, tell ->
        val resolver = getApplication<Application>().contentResolver
        try { (resolver.openOutputStream(target, "wt") ?: throw IOException("no stream")).use { out -> flow.file(item, true)?.inputStream()?.use { it.copyTo(out) } ?: c.download(item, out, progress = tell) } }
        catch (e: Exception) { try { DocumentsContract.deleteDocument(resolver, target) } catch (_: Exception) {}; throw e }
    }
    fun mime(item: Item): String = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ending(item.name)) ?: "application/octet-stream"
    /** Photos, videos and sound open here; everything else in another app. */
    fun open(item: Item) {
        val type = fileType(item.name, false); if (item.kind != Kind.File || item.version != null) return openOutside(item)
        if (type == FileType.Image || type == FileType.Video) {
            val all = if (place == Place(Tab.Media)) media?.seen.orEmpty().filter { mediaPart == MediaPart.Timeline || fileType(it.name, false) == type } else shown.filter { i -> i.kind == Kind.File && fileType(i.name, false).let { it == FileType.Image || it == FileType.Video } }
            choices.openedNow(item.id); viewed = item.id; viewing = if (all.any { it.id == item.id }) all else listOf(item)
            if (type == FileType.Video) watch(item)
            return
        }
        if (type != FileType.Audio) return openOutside(item)
        val near = (if (place == Place(Tab.Media)) media?.audio.orEmpty() else shown).filter { it.kind == Kind.File && fileType(it.name, false) == FileType.Audio }
        choices.openedNow(item.id); notices(); player.play(if (near.any { it.id == item.id }) near else listOf(item), item)
    }
    fun closeViewer() { deck?.drop(); deck = null; viewing = emptyList() }
    fun scroll(pages: androidx.compose.foundation.pager.PagerState, to: Int) { viewModelScope.launch { pages.scrollToPage(to) } }
    /** Plays or pauses a video. Music stops for it. */
    fun watch(item: Item) { player.pause(); val d = deck?.takeIf { it.item.id == item.id } ?: Deck(getApplication(), flow, item).also { deck?.drop(); deck = it }; d.trouble = ""; d.toggle() }
    fun canTrash(item: Item) = !offline && item.kind != Kind.Other && (place.space?.edit ?: own(item))
    /** From the viewer: where it is does not have to be open. */
    fun trashViewed(item: Item) = launchWork("Moving to the trash…") { c ->
        io { c.removeOne(item) }; if (deck?.item?.id == item.id) { deck?.drop(); deck = null }
        viewing = viewing.filter { it.id != item.id }; items = items.filter { it.id != item.id }; reload(); "Moved to the trash: ${item.name}"
    }
    private val told = HashMap<String, PhotoFacts>()
    /** What a photo says about itself. Only its beginning is read. */
    suspend fun factsOf(item: Item): PhotoFacts? {
        val c = client ?: return null; val size = item.size ?: return null; val key = item.id + "@" + item.edition; told[key]?.let { return it }
        return try { io { val n = minOf(size, 262_144L).toInt(); photoFacts(flow.file(item, true)?.inputStream()?.use { s -> ByteArray(n).also { b -> var at = 0; while (at < n) { val r = s.read(b, at, n - at); if (r < 0) break; at += r } } } ?: c.piece(item, 0, n, null).second) }.also { told[key] = it } } catch (_: DriveFailure) { null } catch (_: IOException) { null }
    }
    /** The photo itself, as large as the phone can show it. The text says why there is none. */
    suspend fun wholePhoto(item: Item): Pair<Bitmap?, String> {
        val c = client ?: return null to ""
        if ((item.size ?: 0) > 80_000_000) return null to "This picture is too large to show here."
        if (android.os.Build.VERSION.SDK_INT < 28) return null to "This phone cannot show this kind of picture here."
        return try {
            val file = flow.file(item, true) ?: copyOf(c, item) { }
            io { android.graphics.ImageDecoder.decodeBitmap(android.graphics.ImageDecoder.createSource(file)) { d, info, _ -> d.setTargetSampleSize(((maxOf(info.size.width, info.size.height) + 4095) / 4096).coerceAtLeast(1)) } } to ""
        } catch (e: DriveFailure) { null to (if (e.code == "network") "No connection. This picture is not on this phone." else e.message.orEmpty()) } catch (_: IOException) { null to "This phone cannot show this kind of picture here." }
    }
    private fun copyPlace(item: Item) = File(File(copies(), Integer.toHexString((item.id + item.modified).hashCode())), localName(item.name))
    private suspend fun copyOf(c: DriveClient, item: Item, tell: (Progress) -> Unit): File {
        val file = copyPlace(item); if (file.exists() && file.length() == item.size) return file
        io {
            file.parentFile!!.mkdirs(); val part = File(file.path + ".part" + Thread.currentThread().id)
            try { part.outputStream().use { c.download(item, it, progress = tell) }; if (!part.renameTo(file)) throw IOException("rename") }
            catch (e: IOException) { fail("storage", "The file could not be saved on this phone. There may not be enough space.", e) }
            finally { part.delete() }
        }
        return file
    }
    /** Another app gets a copy to read. The copies are deleted when Drive starts again and at sign-out. */
    fun openOutside(item: Item) {
        flow.file(item, true)?.let { show(item, it); return }
        copyPlace(item).let { if (it.exists() && it.length() == item.size) { show(item, it); return } }
        launchWork("Opening ${item.name}…", true) { c ->
            val older = flow.file(item, false)
            if (older != null && flow.net == Net.None) { show(item, older); return@launchWork "No connection. This is the copy from before the last change." }
            try { show(item, copyOf(c, item) { p -> openProgress = p }) } finally { openProgress = null }
            null
        }
    }
    private fun show(item: Item, file: File) {
        val app = getApplication<Application>(); choices.openedNow(item.id)
        opened = Intent(Intent.ACTION_VIEW).setDataAndType(FileProvider.getUriForFile(app, app.packageName + ".files", file), mime(item)).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
    }
    var openProgress by mutableStateOf<Progress?>(null); private set
}
