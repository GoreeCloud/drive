// SPDX-License-Identifier: Apache-2.0
package com.goreecloud.drive

import android.app.Activity
import android.content.pm.ActivityInfo
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.SurfaceTexture
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.ExifInterface
import android.media.MediaDataSource
import android.media.MediaPlayer
import android.text.format.DateUtils
import android.view.Surface
import android.view.TextureView
import androidx.activity.compose.BackHandler
import androidx.activity.compose.LocalActivity
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculateCentroid
import androidx.compose.foundation.gestures.calculatePan
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.drag
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChanged
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.setProgress
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.goreecloud.ui.material3.GoreeExpressiveBottomSheet
import java.io.IOException
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

// Photos and videos over the whole screen. ---------------------------------------------------------

/** What a photo says about itself. place: it holds where it was taken. */
internal data class PhotoFacts(val taken: Long?, val width: Int, val height: Int, val place: Boolean)
/** From the first part of the file; the rest is not needed. */
internal fun photoFacts(start: ByteArray, zone: ZoneId = ZoneId.systemDefault()): PhotoFacts {
    val size = BitmapFactory.Options().apply { inJustDecodeBounds = true }; BitmapFactory.decodeByteArray(start, 0, start.size, size)
    val said = try { ExifInterface(start.inputStream()) } catch (_: Exception) { null }
    val taken = listOf(ExifInterface.TAG_DATETIME_ORIGINAL, ExifInterface.TAG_DATETIME_DIGITIZED).firstNotNullOfOrNull { t ->
        said?.getAttribute(t)?.let { try { LocalDateTime.parse(it.trim(), DateTimeFormatter.ofPattern("yyyy:MM:dd HH:mm:ss")).atZone(zone).toInstant().toEpochMilli() } catch (_: Exception) { null } } }
    val turned = said?.getAttributeInt(ExifInterface.TAG_ORIENTATION, 1) in 5..8; val w = size.outWidth.coerceAtLeast(0); val h = size.outHeight.coerceAtLeast(0)
    return PhotoFacts(taken, if (turned) h else w, if (turned) w else h, said?.getLatLong(FloatArray(2)) == true)
}

/** One video that is being watched. It stays while the phone is turned. */
internal class Deck(private val app: android.app.Application, private val flow: Flow, val item: Item) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    var playing by mutableStateOf(false); internal set
    var loading by mutableStateOf(false); internal set
    var ready by mutableStateOf(false); internal set
    var at by mutableLongStateOf(0L); internal set
    var length by mutableLongStateOf(0L); internal set
    var shape by mutableFloatStateOf(0f); internal set
    var silent by mutableStateOf(false); private set
    var trouble by mutableStateOf(""); internal set
    private var media: MediaPlayer? = null
    private var source: MediaDataSource? = null
    private var surface: Surface? = null
    private var clock: Job? = null
    private val audio = app.getSystemService(AudioManager::class.java)
    private val sound = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MOVIE).build()
    private val focus = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN).setAudioAttributes(sound).setOnAudioFocusChangeListener { if (it == AudioManager.AUDIOFOCUS_LOSS || it == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) pause() }.build()

    /** What the video is drawn on. It is kept while the phone is turned: with a new one, Android goes back to an earlier picture. */
    var canvas: SurfaceTexture? = null; private set
    fun show(on: SurfaceTexture) { if (canvas != null) return; canvas = on; surface = Surface(on); media?.let { m -> try { m.setSurface(surface) } catch (_: IllegalStateException) { } } }
    /** The video is not shown any more. */
    fun drop() { end(); val on = surface; val under = canvas; surface = null; canvas = null; scope.launch(Dispatchers.IO) { on?.release(); under?.release() } }
    fun toggle() { if (playing) pause() else if (media == null) begin() else resume() }
    private fun begin() {
        val c = flow.session?.client ?: return
        loading = true; trouble = ""
        val from = try { flow.file(item, true)?.let(::FileSource) ?: DriveSource(c, item, 1L shl 20) } catch (_: IOException) { return failed() }
        source = from; val m = MediaPlayer(); media = m
        try {
            m.setAudioAttributes(sound); surface?.let { m.setSurface(it) }
            m.setOnVideoSizeChangedListener { _, w, h -> if (w > 0 && h > 0) shape = w.toFloat() / h }
            m.setOnPreparedListener { if (media === m) { loading = false; ready = true; length = m.duration.toLong().coerceAtLeast(0); if (at > 0) m.seekTo(at, MediaPlayer.SEEK_CLOSEST); volume(); resume() } }
            m.setOnInfoListener { _, what, _ -> if (what == MediaPlayer.MEDIA_INFO_BUFFERING_START) loading = true else if (what == MediaPlayer.MEDIA_INFO_BUFFERING_END) loading = false; false }
            m.setOnCompletionListener { if (media === m) { if ((from as? DriveSource)?.broken == true) failed() else { pause(); at = 0; m.seekTo(0) } } }
            m.setOnErrorListener { _, _, _ -> if (media === m) failed(); true }
            m.setDataSource(from); m.prepareAsync()
        } catch (_: Exception) { failed() }
    }
    private fun failed() { val lost = (source as? DriveSource)?.broken == true; end(); trouble = if (flow.net == Net.None) "No connection. This video is not on this phone." else if (lost) "The connection was interrupted." else "This phone cannot play this video here. Another app may be able to." }
    private fun resume() {
        val m = media ?: return; if (!ready) return
        if (!silent && audio.requestAudioFocus(focus) != AudioManager.AUDIOFOCUS_REQUEST_GRANTED) { trouble = "Another app is using the sound right now."; return }
        try { m.start() } catch (_: IllegalStateException) { return failed() }
        playing = true; clock?.cancel(); clock = scope.launch { while (true) { try { at = m.currentPosition.toLong() } catch (_: IllegalStateException) { break }; delay(250) } }
    }
    fun pause() { val m = media; if (playing && m != null) try { m.pause(); at = m.currentPosition.toLong() } catch (_: IllegalStateException) { }; playing = false; clock?.cancel(); audio.abandonAudioFocusRequest(focus) }
    fun seek(to: Long) { at = to.coerceIn(0, length.coerceAtLeast(0)); val m = media ?: return; if (ready) m.seekTo(at, MediaPlayer.SEEK_CLOSEST) }
    fun hush(on: Boolean) { silent = on; volume(); if (on) audio.abandonAudioFocusRequest(focus) else if (playing) audio.requestAudioFocus(focus) }
    private fun volume() { val v = if (silent) 0f else 1f; try { media?.setVolume(v, v) } catch (_: IllegalStateException) { } }
    fun end() {
        clock?.cancel(); playing = false; loading = false; ready = false; audio.abandonAudioFocusRequest(focus)
        val m = media; val s = source; media = null; source = null
        // It may wait for an answer of the server, so not on the thread of the screen.
        if (m != null) scope.launch(Dispatchers.IO) { try { s?.close(); m.release() } catch (_: Exception) { } }
    }
}

private val INK = Color.White
private val LIGHT = Color(0xFF8EE7F2)
@Composable internal fun ViewerPage(model: DriveModel, share: (Item) -> Unit, trash: (Item) -> Unit, more: (Item) -> Unit) {
    val list = model.viewing; if (list.isEmpty()) return
    val start = remember { list.indexOfFirst { it.id == model.viewed }.coerceAtLeast(0) }
    val pages = rememberPagerState(start) { model.viewing.size }
    val item = list.getOrNull(pages.currentPage) ?: list.last(); val video = fileType(item.name, false) == FileType.Video
    var bare by rememberSaveable { mutableStateOf(false) }
    var wide by rememberSaveable { mutableStateOf(false) }
    var facts by remember { mutableStateOf<Item?>(null) }
    var zoomed by remember { mutableStateOf(false) }
    LaunchedEffect(item.id) { model.viewed = item.id; zoomed = false; if (model.deck?.item?.id != item.id) { model.deck?.drop(); model.deck = null; if (wide) wide = false } }
    BackHandler { if (wide) wide = false else model.closeViewer() }
    val deck = model.deck
    // The controls go by themselves while a video plays.
    LaunchedEffect(bare, deck?.playing, deck?.loading) { if (!bare && deck?.playing == true && !deck.loading) { delay(3500); bare = true } }
    Bars(bare || wide, wide)
    Surface(Modifier.fillMaxSize().testTag("viewer").semantics { paneTitle = item.name }, color = Color.Black, contentColor = INK) {
        Box(Modifier.fillMaxSize()) {
            HorizontalPager(pages, Modifier.fillMaxSize(), key = { model.viewing.getOrNull(it)?.id ?: it }, userScrollEnabled = !zoomed && !wide, beyondViewportPageCount = 1) { n ->
                val i = model.viewing.getOrNull(n) ?: return@HorizontalPager
                if (fileType(i.name, false) == FileType.Video) VideoPage(model, i, n == pages.currentPage, bare) { bare = !bare } else PhotoPage(model, i, n == pages.currentPage, { bare = !bare }) { zoomed = it }
            }
            AnimatedVisibility(!bare && !wide, Modifier.align(Alignment.TopCenter), fadeIn(), fadeOut()) {
                Row(Modifier.fillMaxWidth().background(Brush.verticalGradient(listOf(Color.Black.copy(alpha = .78f), Color.Transparent))).windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Top + WindowInsetsSides.Horizontal)).padding(start = 6.dp, end = 6.dp, top = 6.dp, bottom = 26.dp), verticalAlignment = Alignment.CenterVertically) {
                    IconButton({ model.closeViewer() }) { Sign(Glyph.back, 25.dp, INK, "Back") }
                    Column(Modifier.weight(1f).padding(horizontal = 6.dp)) {
                        Text(item.name, Modifier.semantics { heading() }.testTag("viewed"), fontWeight = FontWeight.SemiBold, fontSize = 17.sp, maxLines = 1, overflow = TextOverflow.MiddleEllipsis)
                        Text(listOfNotNull(item.modified?.let { moment(it) }, item.size?.takeIf { video }?.let(::formatSize)).joinToString(", "), color = INK.copy(alpha = .84f), style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                    IconButton({ more(item) }) { Sign(Glyph.more, 25.dp, INK, "Actions for ${item.name}") }
                }
            }
            AnimatedVisibility(!bare || wide && !bare, Modifier.align(Alignment.BottomCenter), fadeIn(), fadeOut()) {
                Column(Modifier.fillMaxWidth().background(Brush.verticalGradient(0f to Color.Transparent, .2f to Color.Black.copy(alpha = .82f), 1f to Color.Black.copy(alpha = .86f))).windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Bottom + WindowInsetsSides.Horizontal)).padding(top = 30.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    Box(Modifier.padding(horizontal = 16.dp)) { Notice(model) }
                    if (video) Timing(model, item, wide) { wide = it } else if (list.size > 1) Strip(model, list, pages.currentPage) { n -> model.scroll(pages, n) }
                    if (!wide) Row(Modifier.widthIn(max = 560.dp).fillMaxWidth().padding(horizontal = 6.dp, vertical = 4.dp)) {
                        if (model.canExplain(item)) What(Glyph.share, "Share") { model.deck?.pause(); share(item) }
                        if (model.canStar(item)) What(if (item.starred) Glyph.starred else Glyph.star, if (item.starred) "Unstar" else "Star") { model.star(item) }
                        if (model.isKept(item)) What(Glyph.cloud, "Online only") { model.onlineOnly(listOf(item)) } else if (model.canKeep(item)) What(Glyph.offline, "Keep offline") { model.keepOffline(listOf(item)) }
                        What(Glyph.info, "Details") { facts = item }
                        if (model.canTrash(item)) What(Glyph.trash, "Trash") { model.deck?.pause(); trash(item) }
                    }
                }
            }
        }
    }
    facts?.let { i -> PhotoSheet(model, i) { facts = null } }
}
@Composable private fun RowScope.What(glyph: ImageVector, label: String, act: () -> Unit) = Column(Modifier.weight(1f).clip(RoundedCornerShape(20.dp)).clickable(role = Role.Button, onClick = act).heightIn(min = 60.dp).padding(vertical = 7.dp), Arrangement.Center, Alignment.CenterHorizontally) {
    Sign(glyph, 25.dp, INK); Text(label, Modifier.padding(start = 3.dp, end = 3.dp, top = 4.dp), color = INK, fontWeight = FontWeight.SemiBold, letterSpacing = 0.sp, style = MaterialTheme.typography.labelMedium, maxLines = 1, softWrap = false, autoSize = androidx.compose.foundation.text.TextAutoSize.StepBased(9.sp, 12.5.sp))
}
@Composable private fun moment(at: Long) = DateUtils.formatDateTime(LocalContext.current, at, DateUtils.FORMAT_SHOW_DATE or DateUtils.FORMAT_SHOW_YEAR or DateUtils.FORMAT_SHOW_TIME)
/** Light signs on black at the edges of the screen; nothing at all over a bare picture. wide: a video along the long side. */
@Composable private fun Bars(hidden: Boolean, wide: Boolean) {
    val activity = LocalActivity.current ?: return; val view = LocalView.current
    val bars = remember(activity, view) { WindowCompat.getInsetsController(activity.window, view) }
    DisposableEffect(bars) { val top = bars.isAppearanceLightStatusBars; val end = bars.isAppearanceLightNavigationBars; bars.isAppearanceLightStatusBars = false; bars.isAppearanceLightNavigationBars = false
        onDispose { bars.isAppearanceLightStatusBars = top; bars.isAppearanceLightNavigationBars = end; bars.show(WindowInsetsCompat.Type.systemBars()); if (!activity.isChangingConfigurations) activity.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED } }
    LaunchedEffect(hidden) { bars.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE; if (hidden) bars.hide(WindowInsetsCompat.Type.systemBars()) else bars.show(WindowInsetsCompat.Type.systemBars()) }
    LaunchedEffect(wide) { activity.requestedOrientation = if (wide) ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE else ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED }
}
@Composable private fun Strip(model: DriveModel, list: List<Item>, now: Int, go: (Int) -> Unit) {
    val state = rememberLazyListState(now.coerceAtLeast(0)); val middle = with(androidx.compose.ui.platform.LocalDensity.current) { ((LocalConfiguration.current.screenWidthDp.dp - 58.dp) / 2).roundToPx() }
    LaunchedEffect(now) { state.animateScrollToItem(now, -middle + state.layoutInfo.beforeContentPadding) }
    LazyRow(Modifier.fillMaxWidth().padding(bottom = 10.dp).testTag("strip"), state, PaddingValues(horizontal = 12.dp), horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally)) {
        itemsIndexed(list, { _, i -> i.id }) { n, i ->
            val on = n == now; val shape = RoundedCornerShape(9.dp)
            Box(Modifier.size(if (on) 58.dp else 42.dp, 58.dp).clip(shape).then(if (on) Modifier.border(2.5.dp, INK, shape) else Modifier).clickable(role = Role.Button) { go(n) }.semantics { contentDescription = i.name; if (on) stateDescription = "Shown" }.background(Color(0xFF1B2426)), Alignment.Center) {
                val small by produceState<ImageBitmap?>(null, i.id, i.modified) { value = if (hasPicture(i)) model.picture(i, 160)?.asImageBitmap() else null }
                small?.let { Image(it, null, Modifier.fillMaxSize().graphicsLayer { alpha = if (on) 1f else .72f }, contentScale = ContentScale.Crop) } ?: FileIcon(fileType(i.name, false), 26.dp)
            }
        }
    }
}

// A photo ------------------------------------------------------------------------------------------

/** Two fingers or a double tap make it larger. Then the photo itself is fetched, so that it stays sharp. */
@Composable private fun PhotoPage(model: DriveModel, item: Item, shown: Boolean, tap: () -> Unit, larger: (Boolean) -> Unit) {
    val first by produceState<ImageBitmap?>(null, item.id, item.modified) { value = if (hasPicture(item)) model.picture(item, 480, true)?.asImageBitmap() else null }
    var clear by remember(item.id) { mutableStateOf<ImageBitmap?>(null) }
    var whole by remember(item.id) { mutableStateOf<ImageBitmap?>(null) }
    var missing by remember(item.id) { mutableStateOf("") }
    var scale by remember(item.id) { mutableFloatStateOf(1f) }; var move by remember(item.id) { mutableStateOf(Offset.Zero) }; var area by remember { mutableStateOf(IntSize.Zero) }
    LaunchedEffect(item.id, item.modified, shown) { if (shown && clear == null && whole == null) {
        delay(120); clear = if (hasPicture(item)) model.picture(item, 1440, true)?.asImageBitmap() else null
        // The server makes no picture of this kind, so the phone has to read the file.
        if (clear == null && first == null) { val (b, why) = model.wholePhoto(item); whole = b?.asImageBitmap(); missing = why }
    } }
    LaunchedEffect(shown) { if (!shown) { scale = 1f; move = Offset.Zero; if (clear != null) whole = null } }
    val near = scale > 1.6f
    LaunchedEffect(near, shown) { if (near && shown && whole == null) whole = model.wholePhoto(item).first?.asImageBitmap() }
    fun hold(next: Offset, s: Float): Offset { val x = area.width * (s - 1) / 2; val y = area.height * (s - 1) / 2; return Offset(next.x.coerceIn(-x, x), next.y.coerceIn(-y, y)) }
    fun zoom(to: Float, around: Offset) { val s = to.coerceIn(1f, 8f); val c = Offset(area.width / 2f, area.height / 2f); move = if (s == 1f) Offset.Zero else hold((move - (around - c)) * (s / scale) + (around - c), s); scale = s; larger(s > 1f) }
    Box(Modifier.fillMaxSize().onSizeChanged { area = it }
        .pointerInput(item.id) { detectTapGestures(onDoubleTap = { zoom(if (scale > 1f) 1f else 2.5f, it) }) { tap() } }
        .pointerInput(item.id) { awaitEachGesture {
            awaitFirstDown(requireUnconsumed = false)
            do {
                val e = awaitPointerEvent(); val down = e.changes.count { it.pressed }
                if (down > 1) { zoom(scale * e.calculateZoom(), e.calculateCentroid()); move = hold(move + e.calculatePan(), scale); e.changes.forEach { it.consume() } }
                else if (scale > 1f && down == 1) { move = hold(move + e.calculatePan(), scale); e.changes.forEach { if (it.positionChanged()) it.consume() } }
            } while (e.changes.any { it.pressed })
        } }, Alignment.Center) {
        val now = whole ?: clear ?: first
        if (now != null) Image(now, item.name, Modifier.fillMaxSize().graphicsLayer { scaleX = scale; scaleY = scale; translationX = move.x; translationY = move.y }, contentScale = ContentScale.Fit)
        else if (missing.isEmpty()) CircularProgressIndicator(Modifier.semantics { contentDescription = "Loading" }, color = LIGHT)
        else Elsewhere(model, item, missing)
    }
}
@Composable private fun Elsewhere(model: DriveModel, item: Item, why: String, again: (() -> Unit)? = null) = Column(Modifier.padding(36.dp), horizontalAlignment = Alignment.CenterHorizontally) {
    FileIcon(fileType(item.name, false), 84.dp); Text(why, Modifier.padding(top = 20.dp, bottom = 14.dp), color = INK, textAlign = androidx.compose.ui.text.style.TextAlign.Center)
    if (again != null) Button(again, Modifier.padding(bottom = 6.dp)) { Text("Try again") }
    FilledTonalButton({ model.openOutside(item) }) { Text("Open with another app") }
}

// A video ------------------------------------------------------------------------------------------

@Composable private fun VideoPage(model: DriveModel, item: Item, shown: Boolean, bare: Boolean, tap: () -> Unit) {
    val deck = model.deck?.takeIf { shown && it.item.id == item.id }; val view = LocalView.current; val owner = LocalLifecycleOwner.current
    DisposableEffect(deck?.playing) { view.keepScreenOn = deck?.playing == true; onDispose { view.keepScreenOn = false } }
    DisposableEffect(owner, deck) { val o = LifecycleEventObserver { _, e -> if (e == Lifecycle.Event.ON_STOP && (view.context as? Activity)?.isChangingConfigurations != true) deck?.pause() }; owner.lifecycle.addObserver(o); onDispose { owner.lifecycle.removeObserver(o) } }
    Box(Modifier.fillMaxSize().pointerInput(Unit) { detectTapGestures { tap() } }, Alignment.Center) {
        if (deck != null && deck.trouble.isEmpty()) AndroidView({ c -> TextureView(c).apply {
            surfaceTextureListener = object : TextureView.SurfaceTextureListener {
                override fun onSurfaceTextureAvailable(t: SurfaceTexture, w: Int, h: Int) = deck.show(t)
                override fun onSurfaceTextureSizeChanged(t: SurfaceTexture, w: Int, h: Int) = Unit
                // The deck keeps it, and lets it go when the video is closed.
                override fun onSurfaceTextureDestroyed(t: SurfaceTexture) = t !== deck.canvas
                override fun onSurfaceTextureUpdated(t: SurfaceTexture) = Unit
            }
            deck.canvas?.let(::setSurfaceTexture)
        } }, if (deck.shape > 0) Modifier.aspectRatio(deck.shape) else Modifier.fillMaxWidth().aspectRatio(16f / 9))
        if (deck != null && deck.trouble.isNotEmpty()) Elsewhere(model, item, deck.trouble) { model.watch(item) }
        else if (!bare || deck == null || !deck.playing) Row(horizontalArrangement = Arrangement.spacedBy(30.dp), verticalAlignment = Alignment.CenterVertically) {
            if (deck?.ready == true) Round(Glyph.rewind, "Ten seconds back", 58.dp) { deck.seek(deck.at - 10_000) }
            if (deck?.loading == true) Box(Modifier.size(84.dp), Alignment.Center) { CircularProgressIndicator(Modifier.size(56.dp).semantics { contentDescription = "Loading" }, color = LIGHT) }
            else Round(if (deck?.playing == true) Glyph.pause else Glyph.play, if (deck?.playing == true) "Pause" else "Play", 84.dp, Color(0xFF00697A)) { model.watch(item) }
            if (deck?.ready == true) Round(Glyph.forward, "Ten seconds on", 58.dp) { deck.seek(deck.at + 10_000) }
        }
    }
}
@Composable private fun Round(glyph: ImageVector, label: String, size: Dp, fill: Color = Color.Black.copy(alpha = .5f), act: () -> Unit) =
    Box(Modifier.size(size).clip(CircleShape).background(fill).clickable(onClick = act).semantics { contentDescription = label; role = Role.Button }, Alignment.Center) { Sign(glyph, size * .46f, INK) }
@Composable private fun Timing(model: DriveModel, item: Item, wide: Boolean, widen: (Boolean) -> Unit) {
    val deck = model.deck?.takeIf { it.item.id == item.id && it.ready } ?: return
    var held by remember { mutableStateOf<Float?>(null) }
    Column(Modifier.widthIn(max = 900.dp).fillMaxWidth().padding(horizontal = 20.dp)) {
        val part = held ?: if (deck.length > 0) (deck.at.toFloat() / deck.length).coerceIn(0f, 1f) else 0f
        BoxWithConstraints(Modifier.fillMaxWidth().height(48.dp).semantics {
            contentDescription = "How far it is"; stateDescription = "${clock(deck.at)} of ${clock(deck.length)}"; progressBarRangeInfo = ProgressBarRangeInfo(part, 0f..1f); setProgress { to -> deck.seek((to.coerceIn(0f, 1f) * deck.length).toLong()); true }
        }.pointerInput(deck) { awaitEachGesture {
            fun at(x: Float) = (x / size.width).coerceIn(0f, 1f)
            val first = awaitFirstDown(); first.consume(); held = at(first.position.x)
            drag(first.id) { held = at(it.position.x); it.consume() }
            held?.let { deck.seek((it * deck.length).toLong()) }; held = null
        } }, Alignment.CenterStart) {
            Box(Modifier.fillMaxWidth().height(5.dp).background(INK.copy(alpha = .34f), CircleShape)); Box(Modifier.fillMaxWidth(part).height(5.dp).background(LIGHT, CircleShape))
            Box(Modifier.offset(x = (maxWidth - 20.dp) * part).size(20.dp).background(LIGHT, CircleShape))
        }
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text("${clock(held?.let { (it * deck.length).toLong() } ?: deck.at)} of ${clock(deck.length)}", Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
            IconButton({ deck.hush(!deck.silent) }) { Sign(if (deck.silent) Glyph.silent else Glyph.sound, 23.dp, INK, if (deck.silent) "Sound on" else "Sound off") }
            IconButton({ widen(!wide) }) { Sign(if (wide) Glyph.narrow else Glyph.wide, 23.dp, INK, if (wide) "Leave full screen" else "Full screen") }
        }
    }
}

// Details ------------------------------------------------------------------------------------------

@Composable private fun PhotoSheet(model: DriveModel, item: Item, close: () -> Unit) = GoreeExpressiveBottomSheet(item.name, "Close", close) {
    val photo = fileType(item.name, false) == FileType.Image; val scheme = MaterialTheme.colorScheme; val context = LocalContext.current
    val facts by produceState<PhotoFacts?>(null, item.id, item.modified) { value = if (photo) model.factsOf(item) else null }
    LaunchedEffect(item.id) { model.explain(item) }
    val access = model.access?.takeIf { it.item == item.id }
    Column(Modifier.verticalScroll(rememberScrollState())) {
        StateLine(model.badge(item), "")
        val at = facts?.taken ?: item.modified
        if (at != null) Told(Glyph.calendar, DateUtils.formatDateTime(context, at, DateUtils.FORMAT_SHOW_WEEKDAY or DateUtils.FORMAT_SHOW_DATE or DateUtils.FORMAT_SHOW_YEAR), DateUtils.formatDateTime(context, at, DateUtils.FORMAT_SHOW_TIME) + if (facts?.taken != null) ", from the photo" else ", last changed")
        val way = model.whereIs(item); val path = item.path != null && item.by == null && model.place.space == null
        if (way != null) Told(Glyph.folder, way.joinToString(" / "), if (path) "Show in its folder" else "", if (path) ({ close(); model.closeViewer(); model.showInFolder(item) }) else null)
        Told(if (photo) Glyph.image else Glyph.video, item.size?.let(::formatSize) ?: "", facts?.takeIf { it.width > 0 }?.let { "${it.width} by ${it.height} pixels" } ?: "")
        if (model.canExplain(item)) Told(Glyph.people, "Who can open it", access?.let { a -> if (a.others.isEmpty() && a.members == null) "Only you" else (listOfNotNull(if (a.members == null) "You" else "Everyone in ${a.members}") + a.others.map { it.name }).let { l -> if (l.size == 1) l[0] else l.dropLast(1).joinToString(", ") + " and " + l.last() } } ?: model.accessProblem.ifEmpty { "One moment…" }, { close(); model.deck?.pause(); model.showDetails(item, "reasons") })
        if (facts?.place == true) Row(Modifier.padding(top = 10.dp).fillMaxWidth().background(quietFill(), RoundedCornerShape(18.dp)).padding(16.dp)) {
            Sign(Glyph.pin, 24.dp, scheme.primary); Text("This photo says where it was taken. People you share it with can see that too.", Modifier.padding(start = 14.dp))
        }
        Spacer(Modifier.height(16.dp).navigationBarsPadding())
    }
}
@Composable private fun Told(glyph: ImageVector, title: String, note: String, act: (() -> Unit)? = null) = Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).then(if (act != null) Modifier.clickable(role = Role.Button, onClick = act) else Modifier).heightIn(min = 60.dp).padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
    Sign(glyph, 25.dp, MaterialTheme.colorScheme.primary)
    Column(Modifier.weight(1f).padding(start = 16.dp)) { Text(title, fontWeight = FontWeight.SemiBold); if (note.isNotEmpty()) Text(note, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium) }
    if (act != null) Sign(Glyph.next, 18.dp, MaterialTheme.colorScheme.onSurfaceVariant)
}
