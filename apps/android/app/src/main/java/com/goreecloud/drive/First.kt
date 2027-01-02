// SPDX-License-Identifier: Apache-2.0
package com.goreecloud.drive

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.goreecloud.ui.material3.GoreeButtonVariant
import com.goreecloud.ui.material3.GoreeExpressiveButton
import com.goreecloud.ui.material3.GoreeScreenshotMode

internal const val GUIDE_STEPS = 3
private val Night = Color(0xFF00505E); private val Rail = Color(0xFF2F7F8B); private val Lamp = Color(0xFFFFC958); private val Pale = Color(0xFFD8F0F2)

// Setup guide ---------------------------------------------------------------------------

/** One landscape at the top that goes on behind a wave, and the words below. Not a sheet, and no cards. */
@Composable internal fun Guide(model: DriveModel, doors: Doors) {
    val step = model.guide.coerceIn(1, GUIDE_STEPS)
    BackHandler { if (step > 1) model.guideAt(step - 1) else model.guideDone() }
    // The picture behind the clock is dark in both themes.
    val view = androidx.compose.ui.platform.LocalView.current; val window = androidx.activity.compose.LocalActivity.current?.window
    DisposableEffect(window) {
        val bars = window?.let { androidx.core.view.WindowCompat.getInsetsController(it, view) }; val before = bars?.isAppearanceLightStatusBars == true
        bars?.isAppearanceLightStatusBars = false
        onDispose { if (before) bars?.isAppearanceLightStatusBars = true }
    }
    // Taps must not reach the files below.
    Surface(Modifier.fillMaxSize().testTag("guide").semantics { paneTitle = "Setup guide" }.pointerInput(Unit) { awaitEachGesture { awaitFirstDown(false) } }, color = MaterialTheme.colorScheme.surface) {
        BoxWithConstraints(Modifier.fillMaxSize()) {
            val wide = maxWidth > maxHeight && maxWidth >= 600.dp
            // With large text the choices need the room more than the picture does.
            val high = maxHeight * if (step != 2) .465f else if (LocalDensity.current.fontScale > 1.3f) .2f else .41f
            if (wide) Row(Modifier.fillMaxSize()) {
                Scene(step, Modifier.weight(1f).fillMaxHeight(), false)
                Column(Modifier.weight(1f).fillMaxHeight()) {
                    Spacer(Modifier.fillMaxWidth().background(Night).windowInsetsTopHeight(WindowInsets.statusBars))
                    Words(model, doors, step, Modifier.weight(1f).windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.End + WindowInsetsSides.Bottom)).padding(horizontal = 32.dp), true)
                }
            } else Column(Modifier.fillMaxSize()) {
                Scene(step, Modifier.fillMaxWidth().height(high.coerceAtMost(520.dp)), true)
                Words(model, doors, step, Modifier.weight(1f).align(Alignment.CenterHorizontally).widthIn(max = 560.dp).navigationBarsPadding().padding(horizontal = 24.dp))
            }
        }
    }
}
@Composable private fun Scene(step: Int, modifier: Modifier, wave: Boolean) = Box(modifier.background(Night).clearAndSetSemantics { }) {
    AnimatedContent(step, transitionSpec = { fadeIn(tween(420)) togetherWith fadeOut(tween(420)) }, label = "scene") { s ->
        Image(painterResource(when (s) { 1 -> R.drawable.guide_welcome; 2 -> R.drawable.guide_screens; else -> R.drawable.guide_files }), null, Modifier.fillMaxSize(), Alignment.BottomCenter, ContentScale.Crop)
    }
    val surface = MaterialTheme.colorScheme.surface
    if (wave) Canvas(Modifier.align(Alignment.BottomCenter).fillMaxWidth().height(46.dp)) {
        val x = size.width / 390; val y = size.height / 46
        drawPath(Path().apply { moveTo(0f, 30 * y); cubicTo(70 * x, 2 * y, 130 * x, 44 * y, 210 * x, 26 * y); cubicTo(290 * x, 8 * y, 330 * x, -4 * y, 390 * x, 22 * y); lineTo(size.width, size.height + 1); lineTo(0f, size.height + 1); close() }, surface)
    }
}
@Composable private fun Words(model: DriveModel, doors: Doors, step: Int, modifier: Modifier, wide: Boolean = false) = Column(modifier) {
    val place = key(step) { rememberScrollState() }
    Column(Modifier.weight(1f).verticalScroll(place).padding(top = 10.dp, bottom = 12.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            // The storage drive of the icon shows how far it is.
            Canvas(Modifier.size(120.dp, 28.dp)) {
                val d = 1.dp.toPx(); val r = CornerRadius(3 * d)
                drawRoundRect(Night, cornerRadius = CornerRadius(10 * d)); drawRoundRect(Rail, Offset(12 * d, 11 * d), Size(48 * d, 6 * d), r); drawRoundRect(Color.White, Offset(12 * d, 11 * d), Size(48 * d * step / GUIDE_STEPS, 6 * d), r)
                for (k in 1..GUIDE_STEPS) drawCircle(if (k == step) Lamp else if (k < step) Color.White else Rail, 4 * d, Offset((62 + 14 * k) * d, 14 * d))
            }
            Text("Step $step of $GUIDE_STEPS", Modifier.padding(start = 12.dp), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Text(when (step) { 1 -> "All your files, in one private place"; 2 -> "Keep screens private?"; else -> "Bring your first files" },
            Modifier.padding(top = 16.dp).semantics { heading(); liveRegion = LiveRegionMode.Polite }, style = MaterialTheme.typography.headlineMedium, fontSize = 31.sp, lineHeight = 38.sp, fontWeight = FontWeight.Bold)
        Text(when (step) {
            1 -> "Drive keeps them on your own server. Three short steps, and you are ready."
            2 -> "Drive shows private files, so pictures of the screen start blocked. This covers recordings too."
            else -> "Choose some now, or later with the plus button. Up to 2\u00a0GB for each file, and nothing you have is replaced."
        }, Modifier.padding(top = 8.dp), style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
        when (step) {
            2 -> Column(Modifier.padding(top = 8.dp).selectableGroup()) {
                val mode = doors.screenshots.choices.app
                Pick("Block screenshots", "Recommended", mode == GoreeScreenshotMode.Block) { doors.screenshots.choose(GoreeScreenshotMode.Block) }
                Pick("Allow until I leave Drive", null, mode == GoreeScreenshotMode.UntilLeaving) { doors.screenshots.choose(GoreeScreenshotMode.UntilLeaving) }
                Pick("Always allow", null, mode == GoreeScreenshotMode.Always) { doors.screenshots.choose(GoreeScreenshotMode.Always) }
            }
            3 -> GoreeExpressiveButton("Choose files", { model.guideDone(); doors.pick() }, Modifier.fillMaxWidth().padding(top = 20.dp), GoreeButtonVariant.Tonal, enabled = model.canAdd, leadingIcon = { Sign(Glyph.upload, 22.dp) })
        }
    }
    // A line where the words go on below.
    HorizontalDivider(Modifier.padding(bottom = 8.dp), color = if (place.canScrollForward) MaterialTheme.colorScheme.outlineVariant else Color.Transparent)
    val on: @Composable (Modifier) -> Unit = { m -> GoreeExpressiveButton(when (step) { 1 -> "Start"; GUIDE_STEPS -> "Open Drive"; else -> "Next" }, { if (step == GUIDE_STEPS) model.guideDone() else model.guideAt(step + 1) }, m) }
    val back: @Composable (Modifier) -> Unit = { m -> TextButton({ if (step == 1) model.guideDone() else model.guideAt(step - 1) }, m.heightIn(min = 48.dp)) { Text(if (step == 1) "Skip the guide" else "Back", fontWeight = FontWeight.SemiBold, fontSize = 16.sp) } }
    if (wide) Row(Modifier.fillMaxWidth().padding(bottom = 8.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) { back(Modifier); on(Modifier.weight(1f)) }
    else { on(Modifier.fillMaxWidth()); back(Modifier.fillMaxWidth().padding(bottom = 6.dp)) }
}
/** One of several choices, as in the drawings: a ring that fills. */
@Composable internal fun Pick(title: String, detail: String?, chosen: Boolean, choose: () -> Unit) =
    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).selectable(chosen, role = Role.RadioButton, onClick = choose).heightIn(min = 52.dp).padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(24.dp).border(if (chosen) 8.dp else 2.dp, if (chosen) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant, CircleShape))
        Column(Modifier.padding(start = 14.dp)) {
            Text(title, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.SemiBold)
            if (detail != null) Text(detail, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }

// Tips ----------------------------------------------------------------------------------

/** In the order in which they are shown. Each belongs to one real control. */
internal enum class Tip(val title: String, val text: String) {
    New("Everything starts here", "Tap the plus button to add files or a folder."),
    More("More for every file", "Tap the dots to share, move and more. Hold a file to choose several."),
    Access("No guessing who sees it", "Tap here to see each person who can open this file, why, and how to stop it.")
}
/** Where the controls of the tips are on the screen now. */
internal class TipPlaces { val bounds = mutableStateMapOf<Tip, Rect>() }
internal val LocalTips = compositionLocalOf<TipPlaces?> { null }
/** Marks the control of a tip. Using it answers the tip, so it is not shown any more. */
internal fun Modifier.tip(tip: Tip?, learned: (Tip) -> Unit): Modifier = if (tip == null) this else composed {
    val places = LocalTips.current
    DisposableEffect(tip) { onDispose { places?.bounds?.remove(tip) } }
    onGloballyPositioned { places?.bounds?.set(tip, it.boundsInRoot()) }.pointerInput(tip) {
        awaitEachGesture { awaitFirstDown(false, PointerEventPass.Initial); learned(tip) }
    }
}
/** The next tip whose control can be used now. */
internal fun nextTip(seen: Set<Tip>, open: (Tip) -> Boolean): Tip? = Tip.entries.firstOrNull { it !in seen && open(it) }

@Composable internal fun Tips(model: DriveModel, places: TipPlaces, calm: Boolean) = BoxWithConstraints(Modifier.fillMaxSize()) {
    val page = with(LocalDensity.current) { Size(maxWidth.toPx(), maxHeight.toPx()) }
    val fits = { t: Tip -> places.bounds[t]?.let { it.width > 0 && it.height > 0 && it.top >= 0 && it.bottom <= page.height && it.left >= 0 && it.right <= page.width } == true }
    // The page of the details lies over the list, so only its own control counts then.
    val next = if (!calm) null else nextTip(model.tips) { t -> fits(t) && (t == Tip.Access) == (model.details != null) }
    // A moment of rest: not while something moves in or the list is scrolled.
    var ready by remember { mutableStateOf<Tip?>(null) }
    LaunchedEffect(next, places.bounds[next]) { if (next == null) ready = null else if (ready != next) { ready = null; kotlinx.coroutines.delay(450); ready = next } }
    val tip = ready?.takeIf { it == next } ?: return@BoxWithConstraints
    val at = places.bounds[tip] ?: return@BoxWithConstraints
    val d = with(LocalDensity.current) { 1.dp.toPx() }
    Canvas(Modifier.fillMaxSize().clearAndSetSemantics { }) {
        // The dots have an empty rim of their own, and a star may be close to them.
        val grow = if (tip == Tip.More) -4 * d else 5 * d; val r = CornerRadius(minOf(at.height / 2 + grow, 24 * d))
        val from = Offset(at.left - grow, at.top - grow); val size = Size(at.width + 2 * grow, at.height + 2 * grow)
        drawRoundRect(Lamp.copy(alpha = .28f), from - Offset(4 * d, 4 * d), Size(size.width + 8 * d, size.height + 8 * d), CornerRadius(r.x + 4 * d), androidx.compose.ui.graphics.drawscope.Stroke(8 * d))
        drawRoundRect(Lamp, from, size, r, androidx.compose.ui.graphics.drawscope.Stroke(3 * d))
    }
    val below = at.center.y < page.height / 2
    val index = Tip.entries.count { it in model.tips }
    Box(Modifier.layout { measurable, limits ->
        val edge = (12 * d).toInt(); val gap = (24 * d).toInt()
        val p = measurable.measure(Constraints(maxWidth = minOf(limits.maxWidth - 2 * edge, (372 * d).toInt())))
        layout(limits.maxWidth, limits.maxHeight) {
            val x = (at.center.x - p.width / 2).toInt().coerceIn(edge, maxOf(edge, limits.maxWidth - edge - p.width))
            p.place(x, if (below) (at.bottom + gap).toInt() else maxOf(edge, (at.top - gap - p.height).toInt()))
        }
    }) {
        var width by remember { mutableFloatStateOf(0f) }
        var left by remember { mutableFloatStateOf(0f) }
        Canvas(Modifier.matchParentSize().onGloballyPositioned { width = it.size.width.toFloat(); left = it.boundsInRoot().left }) {
            val x = (at.center.x - left).coerceIn(32 * d, maxOf(32 * d, size.width - 32 * d)); val base = if (below) 1f else size.height - 1; val s = if (below) -1 else 1
            drawPath(Path().apply { moveTo(x - 20 * d, base); cubicTo(x - 8 * d, base, x - 6 * d, base + s * 22 * d, x, base + s * 22 * d); cubicTo(x + 6 * d, base + s * 22 * d, x + 8 * d, base, x + 20 * d, base); close() }, Night)
        }
        Column(Modifier.shadow(10.dp, RoundedCornerShape(26.dp)).background(Night, RoundedCornerShape(26.dp)).padding(start = 22.dp, end = 12.dp, top = 20.dp, bottom = 10.dp).testTag("tip").semantics { liveRegion = LiveRegionMode.Polite }) {
            Text(tip.title, color = Color.White, fontSize = 19.sp, lineHeight = 26.sp, fontWeight = FontWeight.Bold)
            Text(tip.text, Modifier.padding(top = 4.dp, end = 10.dp), color = Pale, fontSize = 15.sp, lineHeight = 22.sp)
            Row(Modifier.fillMaxWidth().padding(top = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                Row(Modifier.weight(1f).semantics { contentDescription = "Tip ${index + 1} of ${Tip.entries.size}" }, Arrangement.spacedBy(6.dp)) {
                    for (k in Tip.entries.indices) Box(Modifier.size(8.dp).background(if (k == index) Lamp else if (k < index) Color.White else Color(0xFF4A98A3), CircleShape))
                }
                TextButton({ model.tipsDone() }, colors = ButtonDefaults.textButtonColors(contentColor = Pale)) { Text("No more tips", fontSize = 15.sp) }
                TextButton({ model.tipSeen(tip) }, colors = ButtonDefaults.textButtonColors(contentColor = Color.White)) { Text("Got it", fontWeight = FontWeight.Bold, fontSize = 15.sp) }
            }
        }
    }
}
