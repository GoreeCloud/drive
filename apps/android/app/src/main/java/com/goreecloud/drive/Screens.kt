// SPDX-License-Identifier: Apache-2.0
package com.goreecloud.drive

import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.goreecloud.ui.material3.*
import java.text.DateFormat
import java.util.Calendar
import java.util.Date

/** What only the activity can do. */
internal class Doors(val browser: (String) -> Boolean, val share: (String) -> Unit, val pick: () -> Unit, val save: (Item) -> Unit, val screenshots: GoreeScreenshots)

@Composable internal fun DriveApp(model: DriveModel, doors: Doors) {
    Surface(Modifier.fillMaxSize(), color = GoreeCloudTheme.colors.canvas) {
        when (model.phase) {
            Phase.Starting -> Box(Modifier.fillMaxSize(), Alignment.Center) { DriveMark(size = 88.dp) }
            Phase.SignedOut -> SignInScreen(model, doors)
            Phase.SignedIn -> Files(model, doors)
        }
    }
}

// Sign-in -------------------------------------------------------------------------------

@Composable private fun SignInScreen(model: DriveModel, doors: Doors) = BoxWithConstraints(Modifier.fillMaxSize()) {
    val wide = maxWidth > maxHeight && maxWidth >= 600.dp
    val height = maxHeight
    if (wide) Row(Modifier.fillMaxSize().safeDrawingPadding(), verticalAlignment = Alignment.CenterVertically) {
        SignInText(model, doors, Modifier.weight(1f).fillMaxHeight().verticalScroll(rememberScrollState()).padding(horizontal = 40.dp, vertical = 24.dp))
        Box(Modifier.weight(1f).fillMaxHeight().padding(20.dp).clip(RoundedCornerShape(32.dp)).background(MaterialTheme.colorScheme.primaryContainer), Alignment.Center) { Artwork(Modifier.fillMaxSize(.8f)) }
    } else Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
        Box(Modifier.fillMaxWidth().clip(RoundedCornerShape(bottomStart = 40.dp, bottomEnd = 40.dp)).background(MaterialTheme.colorScheme.primaryContainer).statusBarsPadding()
            .height((height * .38f).coerceIn(150.dp, 340.dp)), Alignment.Center) { Artwork(Modifier.fillMaxSize().padding(24.dp)) }
        SignInText(model, doors, Modifier.fillMaxWidth().navigationBarsPadding().imePadding().padding(horizontal = 28.dp, vertical = 28.dp))
    }
}
@Composable private fun SignInText(model: DriveModel, doors: Doors, modifier: Modifier) = Column(modifier, Arrangement.Center) {
    var change by rememberSaveable { mutableStateOf(model.server.isBlank()) }
    val start = { model.startSignIn(doors.browser) }
    Row(verticalAlignment = Alignment.CenterVertically) {
        DriveMark(size = 52.dp); Spacer(Modifier.width(14.dp))
        Text("GoreeCloud Drive", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold)
    }
    Spacer(Modifier.height(24.dp))
    Text("All your files, in one private place", Modifier.semantics { heading() }, style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
    Spacer(Modifier.height(10.dp))
    Text("Photos, documents and everything else you keep, on your own server.", style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
    Spacer(Modifier.height(24.dp))
    if (change) {
        OutlinedTextField(model.server, { model.server = it.take(300) }, Modifier.fillMaxWidth(), enabled = !model.signingIn, singleLine = true, label = { Text("Address of your Drive") },
            placeholder = { Text("drive.example.org") }, shape = RoundedCornerShape(18.dp),
            keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, keyboardType = KeyboardType.Uri, imeAction = ImeAction.Go), keyboardActions = KeyboardActions(onGo = { start() }))
        Spacer(Modifier.height(16.dp))
    }
    GoreeExpressiveButton("Sign in", start, Modifier.fillMaxWidth(), enabled = model.server.isNotBlank(), busyLabel = if (model.signingIn) "One moment…" else null)
    Text(model.signInText, Modifier.padding(top = 14.dp).heightIn(min = 24.dp).semantics { liveRegion = LiveRegionMode.Polite }, fontWeight = FontWeight.SemiBold)
    if (!change) Row(verticalAlignment = Alignment.CenterVertically) {
        Text(model.server, Modifier.weight(1f, false), color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
        TextButton({ change = true }) { Text("Change") }
    }
    Text("You sign in with your GoreeCloud account in the browser. This app never sees your password.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
}

// Lists ---------------------------------------------------------------------------------

private sealed interface Ask {
    data class Menu(val item: Item) : Ask
    data class TrashMenu(val entry: Trashed) : Ask
    data class Rename(val item: Item) : Ask
    data class Remove(val items: List<Item>) : Ask
    data class Share(val items: List<Item>) : Ask
    data class Purge(val entries: List<Trashed>) : Ask
    data object New : Ask
    data object Folder : Ask
    data class Many(val items: List<Item>) : Ask
    data object Kept : Ask
    data object Account : Ask
    data object Report : Ask
    data object View : Ask
    data object Filter : Ask
    data object Pins : Ask
    data class Look(val item: Item) : Ask
}
private fun barGlyph(tab: Tab, on: Boolean) = when (tab) {
    Tab.Dashboard -> if (on) Glyph.homeFull else Glyph.home; Tab.Files -> if (on) Glyph.folderFull else Glyph.folder; Tab.Media -> if (on) Glyph.mediaFull else Glyph.media
    Tab.Starred -> if (on) Glyph.starred else Glyph.star; else -> if (on) Glyph.menuFull else Glyph.menu
}
@Composable private fun Files(model: DriveModel, doors: Doors) {
    var ask by remember { mutableStateOf<Ask?>(null) }
    var searching by rememberSaveable { mutableStateOf(false) }
    val place = model.place
    LaunchedEffect(place) { searching = false }
    // What was opened from the menu belongs to it, and so on: the entry of the bar stays marked.
    val at = model.places.last { it.tab in BAR }.tab
    val tabs = remember(at) { BAR.map { t -> GoreeDestination(t.name, t.label) { Sign(barGlyph(t, t == at)) } } }
    BackHandler(searching && model.found == null) { searching = false }
    val choosing = model.chosen.isNotEmpty()
    BackHandler(choosing) { model.chooseNone() }
    // The bar keeps its place at the bottom. Without this it would ride up and down on the keyboard.
    val places = remember { TipPlaces() }
    var under by remember { mutableStateOf(0.dp) }
    CompositionLocalProvider(LocalTips provides places) {
    Box(Modifier.fillMaxSize()) {
    GoreeEdgeToEdgeNavigation(tabs, at.name, { model.select(Tab.valueOf(it)) }, Modifier.consumeWindowInsets(WindowInsets.ime).then(if (model.details != null || model.viewing.isNotEmpty() || model.guide <= GUIDE_STEPS) Modifier.clearAndSetSemantics { } else Modifier)) { bars ->
        val bottom = bars.calculateBottomPadding(); SideEffect { under = bottom }
        Box(Modifier.fillMaxSize()) {
            Column(Modifier.fillMaxSize().semantics { paneTitle = place.tab.label }) {
                when {
                    choosing -> Chosen(model, bars.calculateTopPadding())
                    place.tab == Tab.Menu || place.tab == Tab.Syncing -> Spacer(Modifier.height(bars.calculateTopPadding()))
                    else -> Top(model, bars.calculateTopPadding(), searching, { searching = it; if (!it) model.closeSearch() }) { ask = it }
                }
                if (model.offline && place.space != null && !choosing) Offline()
                if (place.tab == Tab.Menu) MenuPage(model, bottom) { ask = Ask.Account } else if (place.tab == Tab.Syncing) SyncingPage(model, bottom) { ask = Ask.Kept } else Listing(model, bottom) { ask = it }
            }
            Column(Modifier.align(Alignment.BottomCenter).fillMaxWidth().padding(bottom = bottom).padding(16.dp), Arrangement.spacedBy(12.dp), Alignment.End) {
                val moving = model.moving.isNotEmpty()
                if (!moving && !choosing && !searching && model.canAdd && model.found == null && model.ready) Plus(Glyph.plus, "Add files or a folder", Modifier.tip(Tip.New, model::tipSeen)) { ask = Ask.New }
                Notice(model)
                if (place.tab != Tab.Syncing) TransferBar(model) { model.also(Tab.Syncing) }
                if (moving) MoveBar(model, model.moving) else if (!searching) MiniPlayer(model.player)
            }
        }
    }
    if (choosing) {
        val all = model.chosenItems
        DeedBar(listOfNotNull(
            if (all.all(model::canExplain)) Deed(Glyph.share, "Share") { ask = Ask.Share(all) } else null,
            if (all.any(model::canKeep)) Deed(Glyph.offline, "Keep offline") { model.keepOffline(all) } else if (all.all(model::isKept)) Deed(Glyph.cloud, "Online only") { model.onlineOnly(all) } else null,
            if (all.all(model::canChange)) Deed(Glyph.move, "Move") { model.chooseNone(); model.moving = all } else null,
            if (all.all(model::canChange)) Deed(Glyph.trash, "Trash") { ask = Ask.Remove(all) } else null,
            if (all.size == 1) Deed(Glyph.moreWide, "More") { ask = Ask.Menu(all[0]) } else if (all.all(model::canStar)) Deed(Glyph.moreWide, "More") { ask = Ask.Many(all) } else null), Modifier.align(Alignment.BottomCenter).navigationBarsPadding().padding(horizontal = 8.dp, vertical = 2.dp))
    }
    }
    if (model.viewing.isNotEmpty()) ViewerPage(model, { ask = Ask.Share(listOf(it)) }, { ask = Ask.Remove(listOf(it)) }) { ask = Ask.Menu(it) }
    model.details?.let { d -> DetailsPage(model, doors, d) { ask = Ask.Menu(d) } }
    val close = { ask = null }
    when (val a = ask) {
        null -> Unit
        is Ask.Menu -> ItemMenu(model, doors, a.item, { close(); model.chooseNone() }) { ask = it }
        is Ask.TrashMenu -> GoreeExpressiveBottomSheet(a.entry.name, "Close", close) {
            GoreeSettingsAction("Restore", { close(); model.restore(a.entry) }, icon = { Sign(Glyph.restore) }, description = "Back to " + (a.entry.parents.joinToString(" / ").ifEmpty { "Drive" }))
            GoreeSettingsAction("Delete forever", { ask = Ask.Purge(listOf(a.entry)) }, icon = { Sign(Glyph.trash) })
        }
        is Ask.Rename -> NameDialog("Rename", "Rename", a.item.name, a.item.kind == Kind.File, close) { close(); model.chooseNone(); model.rename(a.item, it) }
        Ask.Folder -> NameDialog("New folder", "Create", "", false, close) { close(); model.createFolder(it) }
        is Ask.Remove -> Confirm(if (a.items.size == 1) "Move to the trash?" else "Move ${a.items.size} items to the trash?", (if (a.items.size > 1) "They go" else if (a.items[0].kind == Kind.Folder) "“${a.items[0].name}” and everything in it goes" else "“${a.items[0].name}” goes") +
            (if (place.space?.received == true) " to the trash of the owner, ${place.space.name}. Only the owner can restore ${if (a.items.size == 1) "it" else "them"}." else " to the trash. You can restore ${if (a.items.size == 1) "it" else "them"} from there.") +
            (if (a.items.size > 1 && a.items.any { it.kind == Kind.Folder }) " Folders go with everything in them." else ""), "Move to trash", close) { close(); if (model.viewing.isNotEmpty()) model.trashViewed(a.items[0]) else if (a.items.size == 1) { model.chooseNone(); model.remove(a.items[0]) } else model.removeAll(a.items) }
        is Ask.Share -> if (a.items.size == 1) LaunchedEffect(a) { close(); model.chooseNone(); model.showDetails(a.items[0], "share") } else ShareMany(model, a.items) { close(); model.chooseNone() }
        is Ask.Purge -> Confirm(if (a.entries.size == 1) "Delete forever?" else "Empty the trash?",
            (if (a.entries.size == 1) "“${a.entries[0].name}” is" else "All ${a.entries.size} items are") + " deleted for good. This cannot be undone.", "Delete forever", close) { close(); model.purge(a.entries) }
        Ask.New -> PlusMenu(under, close, listOf(PlusDeed(Glyph.upload, "Upload", "Files, up to 2 GB each") { close(); doors.pick() }, PlusDeed(Glyph.newFolder, "New folder", "With its own color and icon") { ask = Ask.Folder }))
        Ask.Kept -> KeptSheet(model, close)
        is Ask.Many -> GoreeExpressiveBottomSheet("${a.items.size} items", "Close", close) {
            val on = a.items.all { it.starred }
            GoreeSettingsAction(if (on) "Remove the stars" else "Star", { close(); model.starAll(a.items, !on) }, icon = { Sign(if (on) Glyph.starred else Glyph.star) })
            if (a.items.any(model::isKept)) GoreeSettingsAction("Online only", { close(); model.onlineOnly(a.items) }, icon = { Sign(Glyph.cloud) }, description = "Takes the copies off this phone. They stay in Drive.")
            Spacer(Modifier.height(12.dp).navigationBarsPadding())
        }
        Ask.Account -> AccountSheet(model, doors, close) { ask = it }
        Ask.Report -> ReportSheet(doors, close)
        Ask.View -> ViewSheet(model, close)
        Ask.Filter -> FilterSheet(model, close)
        Ask.Pins -> PinsSheet(model, close)
        is Ask.Look -> LookSheet(a.item, model.looks[a.item.id] ?: FolderLook.NONE, close) { close(); model.chooseNone(); model.setLook(a.item, it) }
    }
    Tips(model, places, calm = ask == null && model.viewing.isEmpty() && !searching && !choosing && model.moving.isEmpty() && model.working.isEmpty() && model.message == null && model.guide > GUIDE_STEPS && model.ready)
    if (model.guide <= GUIDE_STEPS) Guide(model, doors)
    }
}
@Composable private fun Plus(glyph: androidx.compose.ui.graphics.vector.ImageVector, label: String, modifier: Modifier = Modifier, act: () -> Unit) =
    FloatingActionButton(act, modifier.size(62.dp), RoundedCornerShape(22.dp), MaterialTheme.colorScheme.primary, MaterialTheme.colorScheme.onPrimary) { Sign(glyph, 28.dp, label = label) }
private class PlusDeed(val glyph: androidx.compose.ui.graphics.vector.ImageVector, val title: String, val note: String, val act: () -> Unit)
/** What can be added, right above the button that asked. */
@Composable private fun PlusMenu(under: androidx.compose.ui.unit.Dp, close: () -> Unit, deeds: List<PlusDeed>) =
    androidx.compose.ui.window.Dialog(close, androidx.compose.ui.window.DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        Box(Modifier.fillMaxSize().clickable(remember { androidx.compose.foundation.interaction.MutableInteractionSource() }, null, onClickLabel = "Close", onClick = close).semantics { paneTitle = "Add" }) {
            Column(Modifier.align(Alignment.BottomEnd).windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal)).padding(end = 16.dp, start = 16.dp, bottom = under + 16.dp), Arrangement.spacedBy(14.dp), Alignment.End) {
                Surface(Modifier.widthIn(max = 330.dp).testTag("plus"), RoundedCornerShape(30.dp), MaterialTheme.colorScheme.surfaceContainerLow, shadowElevation = 8.dp) {
                    Column(Modifier.padding(8.dp)) { for (d in deeds) Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(22.dp)).clickable(role = Role.Button, onClick = d.act).heightIn(min = 70.dp).padding(horizontal = 14.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                        Puck(d.glyph)
                        Column(Modifier.padding(start = 15.dp)) { Text(d.title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold); Text(d.note, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium) }
                    } }
                }
                Plus(Glyph.close, "Close", act = close)
            }
        }
    }
/** The head of the page while things are being chosen. */
@Composable private fun Chosen(model: DriveModel, above: androidx.compose.ui.unit.Dp) = Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(bottomStart = 26.dp, bottomEnd = 26.dp)).background(MaterialTheme.colorScheme.primaryContainer).padding(top = above).padding(horizontal = 8.dp, vertical = 11.dp), verticalAlignment = Alignment.CenterVertically) {
    val on = MaterialTheme.colorScheme.onPrimaryContainer; val whole = model.chosen.size == model.shown.count { it.kind != Kind.Other }
    IconButton({ model.chooseNone() }, Modifier.size(52.dp)) { Sign(Glyph.close, 25.dp, on, "End the selection") }
    Text("${model.chosen.size} selected", Modifier.weight(1f).semantics { heading(); liveRegion = LiveRegionMode.Polite }, color = on, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
    TextButton({ if (whole) model.chooseNone() else model.chooseAll() }, colors = ButtonDefaults.textButtonColors(contentColor = on)) { Text(if (whole) "Select none" else "Select all", fontWeight = FontWeight.SemiBold) }
}
@Composable private fun Top(model: DriveModel, above: androidx.compose.ui.unit.Dp, searching: Boolean, search: (Boolean) -> Unit, ask: (Ask) -> Unit) {
    val place = model.place
    val scheme = MaterialTheme.colorScheme
    val clear = androidx.compose.ui.graphics.Color.Transparent
    var text by rememberSaveable(place.trail.lastOrNull()?.id, place.tab) { mutableStateOf("") }
    val focused = LocalFocusManager.current
    LaunchedEffect(searching) { if (!searching) { text = ""; focused.clearFocus() } }
    // The keyboard would cover half of what was found.
    val find = { if (text.isNotBlank()) { focused.clearFocus(); model.search(text) } }
    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(bottomStart = 26.dp, bottomEnd = 26.dp)).background(scheme.primaryContainer.copy(alpha = .5f)).padding(top = above).padding(start = 16.dp, end = 10.dp, top = 10.dp, bottom = 12.dp), verticalAlignment = Alignment.CenterVertically) {
        val pill = RoundedCornerShape(28.dp)
        TextField(text, { text = it.take(200) }, Modifier.weight(1f).clip(pill).border(1.dp, scheme.outlineVariant, pill).onFocusChanged { if (it.isFocused) search(true) }.testTag("search"), singleLine = true, shape = pill, enabled = model.ready || searching,
            placeholder = { Text(if (place.trail.size > 1) "Search in ${place.trail.last().name}" else "Search in Drive", maxLines = 1, overflow = TextOverflow.Ellipsis) },
            colors = TextFieldDefaults.colors(focusedContainerColor = scheme.surface, unfocusedContainerColor = scheme.surface, disabledContainerColor = scheme.surface, focusedIndicatorColor = clear, unfocusedIndicatorColor = clear, disabledIndicatorColor = clear),
            leadingIcon = { if (searching) IconButton({ search(false) }) { Sign(Glyph.back, label = "Close search") } else Sign(Glyph.search, 22.dp, scheme.onSurfaceVariant) },
            trailingIcon = {
                Row {
                    if (searching && model.found == null) IconButton(find, enabled = text.isNotBlank()) { Sign(Glyph.search, label = "Search") }
                    else if (model.found != null || place.tab != Tab.Trash && (place.space != null || place.tab !in listOf(Tab.Dashboard, Tab.Media))) {
                        IconButton({ ask(Ask.View) }) { Sign(Glyph.view, 22.dp, label = if (model.canSort || model.found != null) "View and order: ${model.view.label}, by ${model.sorting.order.label}" else "View: ${model.view.label}") }
                        IconButton({ ask(Ask.Filter) }) { Sign(Glyph.filter, 22.dp, if (model.show == Show.All) LocalContentColor.current else scheme.primary, "Show: ${model.show.label}") }
                    }
                }
            },
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search), keyboardActions = KeyboardActions(onSearch = { find() }))
        Spacer(Modifier.width(8.dp))
        Box(Modifier.size(52.dp).clip(CircleShape).clickable(role = Role.Button, onClick = { ask(Ask.Account) }).semantics { contentDescription = "Account and settings" }, Alignment.Center) { Initial(model.person, 46.dp) }
    }
    if (model.places.size > 1) Row(Modifier.fillMaxWidth().heightIn(min = 60.dp).padding(start = 4.dp, end = 8.dp, top = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        IconButton({ model.back() }) { Sign(Glyph.back, label = "Back") }
        Column(Modifier.weight(1f)) {
            Text(place.trail.lastOrNull()?.name ?: place.tab.label, Modifier.semantics { heading() }.testTag("title"), style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
            val note = if (place.tab == Tab.Trash) model.trashDays?.let { "Things stay here for " + if (it == 1) "1 day." else "$it days." } else place.trail.dropLast(1).joinToString(" / ") { it.name }.ifEmpty { null }
            if (note != null) Text(note, style = MaterialTheme.typography.bodySmall, color = scheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.StartEllipsis)
        }
        if (place.tab == Tab.Trash && model.trash.isNotEmpty()) TextButton({ ask(Ask.Purge(model.trash)) }) { Text("Empty trash") }
    }
    if (model.show != Show.All) Row(Modifier.fillMaxWidth().padding(start = 20.dp, end = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Text("Only: ${model.show.label}", Modifier.weight(1f), color = scheme.onSurfaceVariant); TextButton({ model.show = Show.All }) { Text("Show everything") }
    }
}
/** What is said below a name. short: where there is little room. */
private fun noteOf(i: Item, found: Boolean, short: Boolean): String {
    val where = when {
        i.by != null -> "Shared by ${i.by}"
        found -> i.path?.takeIf { it.isNotEmpty() }?.joinToString(" / ")
        i.path != null -> i.path.joinToString(" / ").ifEmpty { "Drive" }
        else -> null
    }
    val parts = listOfNotNull(where, i.size?.takeIf { i.kind == Kind.File }?.let(::formatSize), i.modified?.let(::shortDate))
    return (if (short) parts.takeLast(2).reversed() else parts).joinToString("  ·  ")
}
@OptIn(ExperimentalMaterial3Api::class)
@Composable private fun Listing(model: DriveModel, below: androidx.compose.ui.unit.Dp, ask: (Ask) -> Unit) {
    val place = model.place
    val found = model.found
    val list = key(place, model.view) { rememberLazyListState() }
    val grid = key(place, model.view) { rememberLazyGridState() }
    // Whoever scrolls wants to see the list, and the last lines must not stay behind the keyboard.
    val focused = LocalFocusManager.current
    LaunchedEffect(list, grid) { snapshotFlow { list.isScrollInProgress || grid.isScrollInProgress }.collect { if (it) focused.clearFocus() } }
    val keyboard = WindowInsets.ime.asPaddingValues().calculateBottomPadding()
    PullToRefreshBox(model.loading && model.ready, { model.reload() }, Modifier.fillMaxSize()) {
        val shown = model.shown
        val count = if (found == null && place.tab == Tab.Trash) model.trash.size else shown.size
        val hidden = model.show != Show.All && (found?.first ?: model.items).isNotEmpty()
        val end = maxOf(below + (if (model.player.now != null) 184.dp else 96.dp), keyboard)
        when {
            model.problem.isNotEmpty() -> Blank(Glyph.close, "This could not be loaded", model.problem) { GoreeExpressiveButton("Try again", { model.reload() }, variant = GoreeButtonVariant.Tonal)
                if (!model.flow.nothing && place.tab != Tab.Files) TextButton({ model.select(Tab.Files) }, Modifier.padding(top = 8.dp)) { Text("Show what is on this phone") } }
            !model.ready -> Box(Modifier.fillMaxSize(), Alignment.Center) { CircularProgressIndicator(Modifier.semantics { contentDescription = "Loading" }) }
            // Somebody who is new here: one clear hint instead of empty parts.
            found == null && place.tab == Tab.Dashboard && place.space == null && model.dash?.let { it.cards.isEmpty() && it.pins?.isEmpty() == true } == true -> Blank(Glyph.home, place.tab.empty, place.tab.hint)
            found == null && place.tab == Tab.Dashboard && place.space == null -> Dashboard(model, end, { model.openPins(); ask(Ask.Pins) }, { ask(Ask.Menu(it)) }) { i ->
                Line(i.name, fileType(i.name, false), listOfNotNull(i.modified?.let(::shortDate), i.path?.joinToString(" / ")?.ifEmpty { "Drive" }).joinToString("  ·  "), model, i, onMore = { ask(Ask.Menu(i)) }) { model.open(i) }
            }
            found == null && place.tab == Tab.Media && place.space == null -> MediaPage(model, end, { ask(Ask.Menu(it)) }) { glyph, title, hint -> Blank(glyph, title, hint) }
            count == 0 && model.arriving.isNotEmpty() -> LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(start = 8.dp, end = 8.dp, top = 8.dp, bottom = end)) { items(model.arriving) { Arriving(it) { model.also(Tab.Syncing) } } }
            count == 0 && hidden -> Blank(Glyph.filter, "Nothing of this kind here", "Only “${model.show.label}” is shown.") { GoreeExpressiveButton("Show everything", { model.show = Show.All }, variant = GoreeButtonVariant.Tonal) }
            count == 0 && found != null -> Blank(Glyph.search, "Nothing found", "Only file and folder names are searched.")
            count == 0 && place.space != null && place.tab != Tab.Files -> Blank(Glyph.folder, "This folder is empty", "")
            count == 0 -> Blank(when (place.tab) { Tab.Recent -> Glyph.clock; Tab.Starred -> Glyph.star; Tab.Shared -> Glyph.users; Tab.Trash -> Glyph.trash; else -> Glyph.folder }, place.tab.empty, place.tab.hint)
            found == null && place.tab == Tab.Trash -> LazyColumn(Modifier.fillMaxSize().testTag("list"), list, PaddingValues(start = 8.dp, end = 8.dp, top = 8.dp, bottom = end)) {
                items(model.trash, { it.key }) { e ->
                    Line(e.name, fileType(e.name, e.folder), "Deleted " + shortDate(e.deleted) + (model.trashDays?.let { d -> daysLeft(e.deleted, d).let { if (it == 0) "  ·  Gone soon" else if (it == 1) "  ·  Gone in 1 day" else "  ·  Gone in $it days" } } ?: "") + (if (e.parents.isEmpty()) "" else "  ·  " + e.parents.joinToString(" / ")), onMore = { ask(Ask.TrashMenu(e)) }) { ask(Ask.TrashMenu(e)) }
                }
            }
            else -> {
                val picking = model.chosen.isNotEmpty(); val still = model.moving.isNotEmpty()
                val open = { i: Item -> if (picking) model.choose(i) else if (i.kind == Kind.Folder) model.enter(i, found != null) else if (!still) model.open(i) }
                val hold = { i: Item -> if (!still) model.choose(i) }
                val head: @Composable () -> Unit = { Text((if (count == 1) "1 result" else "$count results") + if (found?.second == true) ". Not every folder was searched: open one further down and search there." else "",
                    Modifier.padding(horizontal = 12.dp, vertical = 8.dp).semantics { liveRegion = LiveRegionMode.Polite }, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium) }
                when (val view = model.view) {
                    View.List, View.Compact -> LazyColumn(Modifier.fillMaxSize().testTag("list"), list, PaddingValues(start = 8.dp, end = 8.dp, top = 8.dp, bottom = end)) {
                        if (found != null) item { head() }
                        items(model.arriving) { Arriving(it) { model.also(Tab.Syncing) } }
                        items(shown, { it.id }) { i ->
                            Line(i.name, fileType(i.name, i.kind == Kind.Folder), noteOf(i, found != null, view == View.Compact), model, i, enabled = i.kind != Kind.Other, tip = i.id == shown.firstOrNull()?.id, compact = view == View.Compact,
                                chosen = if (picking) i.id in model.chosen else null, onHold = { hold(i) }, onMore = { ask(Ask.Menu(i)) }) { open(i) }
                        }
                    }
                    View.Tiles, View.Large -> LazyVerticalGrid(GridCells.Adaptive(if (view == View.Large) 300.dp else 156.dp), Modifier.fillMaxSize().testTag("tiles"), grid, PaddingValues(start = 18.dp, end = 18.dp, top = 16.dp, bottom = end), horizontalArrangement = Arrangement.spacedBy(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        if (found != null) item("head", { GridItemSpan(maxLineSpan) }) { head() }
                        items(model.arriving, span = { GridItemSpan(maxLineSpan) }) { Arriving(it) { model.also(Tab.Syncing) } }
                        items(shown, { it.id }) { i -> Tile(model, i, noteOf(i, found != null, view == View.Tiles), view == View.Large, if (picking) i.id in model.chosen else null, { hold(i) }, { ask(Ask.Menu(i)) }) { open(i) } }
                    }
                }
            }
        }
    }
}
/** A file that is not in Drive yet. */
@Composable private fun Arriving(t: Transfer, show: () -> Unit) = Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).clickable(onClickLabel = "Show what is on its way", onClick = show).heightIn(min = 66.dp).padding(horizontal = 12.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
    Box(Modifier.size(44.dp), Alignment.Center) { FileIcon(fileType(t.name, false), 40.dp) }
    Column(Modifier.weight(1f).padding(start = 14.dp)) { Text(t.name, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium, maxLines = 2, overflow = TextOverflow.MiddleEllipsis); StateLine(t.mark, if (t.size > 0) formatSize(t.size) else "") }
}
@Composable private fun Offline() = Row(Modifier.padding(start = 16.dp, end = 16.dp, top = 10.dp).fillMaxWidth().clip(RoundedCornerShape(18.dp)).background(quietFill()).padding(horizontal = 16.dp, vertical = 12.dp).semantics(true) { liveRegion = LiveRegionMode.Polite }, verticalAlignment = Alignment.CenterVertically) {
    Sign(Glyph.cloud, 22.dp, MaterialTheme.colorScheme.onSurfaceVariant)
    Text("No connection. This is what you keep on this phone.", Modifier.padding(start = 12.dp), style = MaterialTheme.typography.bodyMedium)
}
/** chosen: null while nothing is being chosen. */
@Composable private fun Line(name: String, type: FileType, detail: String, model: DriveModel? = null, item: Item? = null, enabled: Boolean = true, tip: Boolean = false, compact: Boolean = false, chosen: Boolean? = null, onHold: (() -> Unit)? = null, onMore: () -> Unit, onOpen: () -> Unit) {
    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(if (chosen == true) MaterialTheme.colorScheme.primaryContainer.copy(alpha = .5f) else androidx.compose.ui.graphics.Color.Transparent)
        .combinedClickable(enabled, onLongClickLabel = if (onHold == null) "Show actions" else "Choose", onLongClick = onHold ?: onMore, onClick = onOpen).semantics { if (chosen != null) stateDescription = if (chosen) "Chosen" else "Not chosen" }
        .heightIn(min = if (compact) 48.dp else 66.dp).padding(start = 12.dp, top = if (compact) 2.dp else 6.dp, bottom = if (compact) 2.dp else 6.dp), verticalAlignment = Alignment.CenterVertically) {
        val picture by produceState<androidx.compose.ui.graphics.ImageBitmap?>(null, item?.id, item?.modified) { value = if (model != null && item != null && hasPicture(item)) model.picture(item)?.asImageBitmap() else null }
        val size = if (compact) 28.dp else 44.dp
        if (chosen != null) { Ring(chosen); Spacer(Modifier.width(12.dp)) }
        Box(Modifier.size(size), Alignment.Center) {
            picture?.let { Image(it, null, Modifier.fillMaxSize().clip(RoundedCornerShape(if (compact) 7.dp else 12.dp)), contentScale = ContentScale.Crop) }
                ?: if (type == FileType.Folder) FolderIcon(item?.let { model?.looks?.get(it.id) } ?: FolderLook.NONE, size, name = name) else FileIcon(type, size - 4.dp)
        }
        val badge = if (item != null && model != null && item.kind != Kind.Other) model.badge(item) else null
        if (compact) Row(Modifier.weight(1f).padding(start = 12.dp, end = if (enabled) 0.dp else 12.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
            Text(name, Modifier.weight(1f), fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.MiddleEllipsis)
            Text(detail.substringBefore("  ·  "), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1)
            if (badge != null) BadgeSign(badge, 17.dp, badge.label)
        } else Column(Modifier.weight(1f).padding(start = 14.dp)) {
            Text(name, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium, maxLines = 2, overflow = TextOverflow.MiddleEllipsis)
            if (badge != null) StateLine(badge, detail) else if (detail.isNotEmpty()) Text(detail, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        if (item?.starred == true) Box(Modifier.padding(start = 8.dp)) { Sign(Glyph.starred, 18.dp, MaterialTheme.colorScheme.primary, "Starred") }
        if (enabled && chosen == null) IconButton(onMore, if (tip && model != null) Modifier.tip(Tip.More, model::tipSeen) else Modifier) { Sign(Glyph.more, label = "Actions for $name") } else if (chosen != null) Spacer(Modifier.width(12.dp))
    }
}
@Composable private fun Blank(glyph: androidx.compose.ui.graphics.vector.ImageVector, title: String, hint: String, action: @Composable () -> Unit = {}) =
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(32.dp), Arrangement.Center, Alignment.CenterHorizontally) {
        Box(Modifier.size(104.dp).background(MaterialTheme.colorScheme.primaryContainer, CircleShape), Alignment.Center) { Sign(glyph, 48.dp, MaterialTheme.colorScheme.onPrimaryContainer) }
        Text(title, Modifier.padding(top = 20.dp), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center)
        if (hint.isNotEmpty()) Text(hint, Modifier.padding(top = 6.dp, bottom = 20.dp), color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
        action()
        Spacer(Modifier.height(72.dp))
    }
internal fun shortDate(time: Long): String {
    val then = Calendar.getInstance().apply { timeInMillis = time }
    val today = Calendar.getInstance()
    val sameDay = then.get(Calendar.YEAR) == today.get(Calendar.YEAR) && then.get(Calendar.DAY_OF_YEAR) == today.get(Calendar.DAY_OF_YEAR)
    return if (sameDay) DateFormat.getTimeInstance(DateFormat.SHORT).format(Date(time)) else DateFormat.getDateInstance(DateFormat.MEDIUM).format(Date(time))
}

// Actions -------------------------------------------------------------------------------

@Composable private fun ItemMenu(model: DriveModel, doors: Doors, item: Item, close: () -> Unit, ask: (Ask) -> Unit) = GoreeExpressiveBottomSheet(item.name, "Close", close) {
    val line: @Composable () -> Unit = { HorizontalDivider(Modifier.padding(vertical = 4.dp), color = MaterialTheme.colorScheme.outlineVariant) }
    Column(Modifier.verticalScroll(rememberScrollState())) {
        val folder = item.kind == Kind.Folder
        Row(Modifier.fillMaxWidth().padding(bottom = 10.dp), verticalAlignment = Alignment.CenterVertically) {
            if (folder) FolderIcon(model.looks[item.id] ?: FolderLook.NONE, 54.dp, name = item.name) else FileIcon(fileType(item.name, false), 50.dp)
            Column(Modifier.padding(start = 14.dp)) {
                StateLine(model.badge(item), "")
                Text(noteOf(item, true, false), color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 3, overflow = TextOverflow.Ellipsis)
            }
        }
        if (model.canExplain(item)) {
            GoreeSettingsAction("Share", { ask(Ask.Share(listOf(item))) }, icon = { Sign(Glyph.share) }, description = "Choose people who can open or change it.")
            GoreeSettingsAction("Who can open it", { close(); model.showDetails(item, "reasons") }, icon = { Sign(Glyph.people) })
            line()
        }
        if (folder) GoreeSettingsAction("Open", { close(); model.enter(item, model.found != null) }, icon = { Sign(Glyph.folder) })
        else {
            GoreeSettingsAction("Open with another app", { close(); model.openOutside(item) }, icon = { Sign(Glyph.open) })
            GoreeSettingsAction("Save to phone", { close(); doors.save(item) }, icon = { Sign(Glyph.download) })
        }
        val from = model.flow.rootOf(item)
        if (model.isKept(item)) GoreeSettingsAction("Online only", { close(); model.onlineOnly(listOf(item)) }, icon = { Sign(Glyph.cloud) }, description = "Takes the copy off this phone. It stays in Drive.")
        else if (from != null) GoreeSettingsAction("Kept with “${from.name}”", { close(); model.also(Tab.Syncing) }, icon = { Sign(Glyph.offline) }, description = "The whole folder is on this phone.")
        else if (model.canKeep(item)) GoreeSettingsAction("Keep offline", { close(); model.keepOffline(listOf(item)) }, icon = { Sign(Glyph.offline) }, description = "Opens without a connection, and stays up to date.")
        if (model.canLook(item)) GoreeSettingsAction("Color and icon", { ask(Ask.Look(item)) }, icon = { Sign(Glyph.palette) })
        if (model.canStar(item)) GoreeSettingsAction(if (item.starred) "Remove star" else "Star", { close(); model.star(item) }, icon = { Sign(if (item.starred) Glyph.starred else Glyph.star) })
        if (model.canPin(item)) GoreeSettingsAction(if (model.pinned(item)) "Take off Home" else "Put on Home", { close(); model.pin(item) }, icon = { Sign(Glyph.home) })
        if (item.path != null && item.by == null && model.found == null) GoreeSettingsAction("Show in its folder", { close(); model.showInFolder(item) }, icon = { Sign(Glyph.folder) })
        if (model.details == null && item.kind != Kind.Other) GoreeSettingsAction("Details", { close(); model.showDetails(item) }, icon = { Sign(Glyph.info) }, description = if (model.canListVersions(item)) "Also earlier versions." else null)
        if (model.canChange(item)) {
            line()
            GoreeSettingsAction("Rename", { ask(Ask.Rename(item)) }, icon = { Sign(Glyph.edit) })
            GoreeSettingsAction("Move", { close(); model.closeDetails(); model.moving = listOf(item) }, icon = { Sign(Glyph.move) }, description = "Then open the folder it should go to.")
            GoreeSettingsAction("Move to trash", { ask(Ask.Remove(listOf(item))) }, icon = { Sign(Glyph.trash) })
        }
        Spacer(Modifier.navigationBarsPadding())
    }
}
/** Gives several things to one person at once. */
@Composable private fun ShareMany(model: DriveModel, items: List<Item>, close: () -> Unit) {
    BackHandler { close() }
    Surface(Modifier.fillMaxSize().testTag("share-many"), color = MaterialTheme.colorScheme.surface) {
        Box(Modifier.fillMaxSize().safeDrawingPadding(), Alignment.TopCenter) {
            Column(Modifier.widthIn(max = 600.dp).fillMaxSize()) {
                Row(Modifier.fillMaxWidth().height(56.dp).padding(horizontal = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                    IconButton(close) { Sign(Glyph.back, label = "Back to the files") }
                    Text("${items.size} items", Modifier.padding(horizontal = 4.dp), fontWeight = FontWeight.SemiBold)
                }
                Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(horizontal = 20.dp)) { SharePage(model, items); Spacer(Modifier.height(96.dp)) }
            }
            Box(Modifier.align(Alignment.BottomCenter).padding(16.dp)) { Notice(model) }
        }
    }
}
@Composable private fun NameDialog(title: String, action: String, first: String, file: Boolean, close: () -> Unit, done: (String) -> Unit) {
    // Without the ending, so that typing keeps it.
    var value by remember { mutableStateOf(TextFieldValue(first, TextRange(0, if (file && ending(first).isNotEmpty()) first.lastIndexOf('.') else first.length))) }
    val focus = remember { FocusRequester() }
    val error = value.text.takeIf { it.isNotBlank() }?.let { try { portableName(it.trim()); null } catch (e: DriveFailure) { e.message } }
    val ready = value.text.isNotBlank() && error == null && value.text.trim() != first
    LaunchedEffect(Unit) { focus.requestFocus() }
    AlertDialog(close, { TextButton({ done(value.text.trim()) }, enabled = ready) { Text(action) } }, dismissButton = { TextButton(close) { Text("Cancel") } }, title = { Text(title) }, text = {
        OutlinedTextField(value, { value = it }, Modifier.fillMaxWidth().focusRequester(focus), singleLine = true, label = { Text("Name") }, isError = error != null, supportingText = error?.let { { Text(it) } },
            shape = RoundedCornerShape(16.dp), keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done), keyboardActions = KeyboardActions(onDone = { if (ready) done(value.text.trim()) }))
    })
}
@Composable internal fun Confirm(title: String, text: String, action: String, close: () -> Unit, keep: String = "Cancel", danger: Boolean = true, done: () -> Unit) =
    AlertDialog(close, { TextButton(done, colors = ButtonDefaults.textButtonColors(contentColor = if (danger) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary)) { Text(action) } }, dismissButton = { TextButton(close) { Text(keep) } }, title = { Text(title) }, text = { Text(text) })

// Bars above the list --------------------------------------------------------------------

@Composable private fun Bar(content: @Composable RowScope.() -> Unit) =
    Surface(Modifier.fillMaxWidth().widthIn(max = 560.dp), RoundedCornerShape(20.dp), MaterialTheme.colorScheme.inverseSurface, MaterialTheme.colorScheme.inverseOnSurface, shadowElevation = 6.dp) {
        Row(Modifier.heightIn(min = 56.dp).padding(start = 18.dp, end = 6.dp, top = 4.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically, content = content)
    }
@Composable internal fun Notice(model: DriveModel) {
    val message = model.message
    LaunchedEffect(message) { if (message != null && !message.second) { kotlinx.coroutines.delay(5000); if (model.message === message) model.message = null } }
    if (model.working.isNotEmpty()) Bar {
        CircularProgressIndicator(Modifier.size(22.dp), color = MaterialTheme.colorScheme.inversePrimary, strokeWidth = 3.dp)
        val p = model.openProgress
        Text(model.working + if (p != null && p.total > 0) " ${p.done * 100 / p.total} %" + (if (p.waiting) ", waiting for the connection" else "") else "", Modifier.weight(1f).padding(horizontal = 14.dp, vertical = 8.dp).semantics { liveRegion = LiveRegionMode.Polite })
        if (model.canStop) TextButton({ model.stop() }, colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.inversePrimary)) { Text("Cancel") }
    } else if (message != null) Bar {
        Text(message.first, Modifier.weight(1f).padding(vertical = 8.dp).testTag("message").semantics { liveRegion = if (message.second) LiveRegionMode.Assertive else LiveRegionMode.Polite })
        IconButton({ model.message = null }) { Sign(Glyph.close, 20.dp, label = "Close this message") }
    }
}
@Composable private fun MoveBar(model: DriveModel, items: List<Item>) = Bar {
    Text(if (items.size == 1) "Moving “${items[0].name}”" else "Moving ${items.size} items", Modifier.weight(1f), maxLines = 2, overflow = TextOverflow.MiddleEllipsis)
    val colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.inversePrimary, disabledContentColor = MaterialTheme.colorScheme.inverseOnSurface.copy(alpha = .5f))
    TextButton({ model.moving = emptyList() }, colors = colors) { Text("Cancel") }
    TextButton({ model.moveHere() }, enabled = model.canMoveHere && model.working.isEmpty(), colors = colors) { Text("Move here") }
}
private fun percent(p: Progress) = if (p.total > 0) (p.done * 100 / p.total).toInt() else 0
@Composable private fun TransferBar(model: DriveModel, show: () -> Unit) {
    val list = model.transfers.toList()
    if (list.isEmpty()) return
    val open = list.filter { it.open }
    val now = open.firstOrNull { it.running }
    val failed = list.count { it.failed }
    val text = if (open.isEmpty()) (if (failed == 0) (if (list.size == 1) "${list[0].result}: ${list[0].name}" else "${list.size} files done") else "$failed of ${list.size} not finished")
        else "${if (now?.up ?: open[0].up) "Uploading" else "Saving"} ${list.size - open.size + 1} of ${list.size}" + (now?.progress?.let { if (it.waiting) ", waiting for the connection" else "  ·  ${percent(it)} %" } ?: "")
    Bar {
        Text(text, Modifier.weight(1f).testTag("transfers"), maxLines = 2)
        TextButton(show, colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.inversePrimary)) { Text("Show") }
        if (open.isEmpty()) IconButton({ model.clearTransfers() }) { Sign(Glyph.close, 20.dp, label = "Close the list of transfers") }
    }
}
// Settings ------------------------------------------------------------------------------

@Composable private fun Head(text: String) = Text(text, Modifier.padding(top = 20.dp, bottom = 6.dp).semantics { heading() }, color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
@Composable private fun AccountSheet(model: DriveModel, doors: Doors, close: () -> Unit, ask: (Ask) -> Unit) = GoreeExpressiveBottomSheet(model.person.ifBlank { "Account" }, "Close", close) {
    Column(Modifier.verticalScroll(rememberScrollState())) {
        Text(model.choices.server, color = MaterialTheme.colorScheme.onSurfaceVariant)
        model.home?.let { h -> if (h.used != null) {
            Head("Storage")
            Text(formatSize(h.used) + (h.total?.let { " of ${formatSize(it)} used" } ?: " used"))
            h.total?.let { LinearProgressIndicator({ (h.used.toFloat() / it).coerceIn(0f, 1f) }, Modifier.fillMaxWidth().padding(vertical = 10.dp)) }
        } }
        Head("Drive")
        GoreeSettingsAction("Trash", { close(); model.openTrash() }, icon = { Sign(Glyph.trash) }, description = "Bring back what you deleted, or delete it forever.")
        Spacer(Modifier.height(12.dp))
        GoreeScreenshotSettings(doors.screenshots)
        Head("Support")
        GoreeSettingsAction("Report a problem", { ask(Ask.Report) }, icon = { Sign(Glyph.edit) }, description = "You see the whole report and decide where it goes.")
        GoreeSettingsAction("Help and source code", { doors.browser("https://github.com/GoreeCloud/drive") }, icon = { Sign(Glyph.open) })
        GoreeSettingsAction("Security problems", { doors.browser("https://github.com/GoreeCloud/drive/blob/main/SECURITY.md") }, icon = { Sign(Glyph.shield) }, description = "How to report one without making it public.")
        Head("Account")
        GoreeSettingsAction("Setup guide", { close(); model.guideAt(1) }, icon = { Sign(Glyph.info) }, description = "Changes no file and no other setting.")
        GoreeSettingsAction("Show the tips again", { close(); model.tipsAgain() }, icon = { Sign(Glyph.star) })
        GoreeSettingsAction("Sign out", { close(); model.signOut() }, icon = { Sign(Glyph.leave) }, description = "Everything from Drive is removed from this phone, also what is kept offline.")
        Text("GoreeCloud Drive ${BuildConfig.VERSION_NAME}", Modifier.padding(vertical = 20.dp).navigationBarsPadding(), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}
/** Nothing is sent by Drive itself. The text goes to an app that the person chooses. */
@Composable private fun ReportSheet(doors: Doors, close: () -> Unit) = GoreeExpressiveBottomSheet("Report a problem", "Close", close) {
    var what by rememberSaveable { mutableStateOf("") }
    var wanted by rememberSaveable { mutableStateOf("") }
    var details by rememberSaveable { mutableStateOf(false) }
    val report = report(what, wanted, details)
    Column(Modifier.verticalScroll(rememberScrollState()).imePadding(), Arrangement.spacedBy(12.dp)) {
        Text("Drive sends nothing by itself. Leave out passwords and private file names.", color = MaterialTheme.colorScheme.onSurfaceVariant)
        OutlinedTextField(what, { what = it.take(4000) }, Modifier.fillMaxWidth(), label = { Text("What happened, step by step?") }, minLines = 3, shape = RoundedCornerShape(16.dp))
        OutlinedTextField(wanted, { wanted = it.take(2000) }, Modifier.fillMaxWidth(), label = { Text("What did you expect?") }, minLines = 2, shape = RoundedCornerShape(16.dp))
        GoreeExpressiveSwitch("Add the versions of Drive and Android", details, { details = it })
        if (what.isNotBlank()) { Text("This is the report", fontWeight = FontWeight.SemiBold); Text(report, style = MaterialTheme.typography.bodySmall) }
        GoreeExpressiveButton("Choose an app to send it", { close(); doors.share(report) }, Modifier.fillMaxWidth(), enabled = what.isNotBlank())
        Spacer(Modifier.height(12.dp).navigationBarsPadding())
    }
}
internal fun report(what: String, wanted: String, details: Boolean): String = listOfNotNull("Problem in GoreeCloud Drive for Android", "What happened:\n" + what.trim(),
    wanted.trim().ifEmpty { null }?.let { "Expected:\n$it" }, if (details) "Drive ${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE}), Android ${android.os.Build.VERSION.RELEASE} (${android.os.Build.VERSION.SDK_INT})" else null).joinToString("\n\n")
