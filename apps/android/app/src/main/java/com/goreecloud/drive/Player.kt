// SPDX-License-Identifier: Apache-2.0
package com.goreecloud.drive

import android.app.Application
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.graphics.drawable.Icon
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaDataSource
import android.media.MediaMetadata
import android.media.MediaMetadataRetriever
import android.media.MediaPlayer
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.SwipeToDismissBox
import androidx.compose.material3.Text
import androidx.compose.material3.rememberSwipeToDismissBoxState
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import java.io.File
import java.io.IOException
import java.io.RandomAccessFile
import java.util.concurrent.ExecutionException
import java.util.concurrent.Executors
import java.util.concurrent.FutureTask
import java.util.concurrent.RejectedExecutionException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.runInterruptible

// Music and recordings, played in Drive. They come from the copy on the phone, or piece by piece from the server. ------------

/**
 * Reads a file from Drive in pieces and keeps the last ones, so that nobody waits for the whole file. get: a piece from an
 * offset on. ahead: runs something beside, to have the next piece ready before it is needed.
 */
internal class Pieces(private val size: Long, private val piece: Long = PIECE, private val ahead: ((Runnable) -> Unit)? = null, private val get: (Long, Int) -> ByteArray) {
    private val held = object : LinkedHashMap<Long, FutureTask<ByteArray>>(8, .75f, true) { override fun removeEldestEntry(eldest: MutableMap.MutableEntry<Long, FutureTask<ByteArray>>) = this.size > 8 }
    private fun task(index: Long): Pair<FutureTask<ByteArray>, Boolean> = synchronized(held) { held[index]?.let { it to false } ?: FutureTask { get(index * piece, minOf(piece, size - index * piece).toInt()) }.let { held[index] = it; it to true } }
    private fun forget(index: Long, task: FutureTask<ByteArray>) = synchronized(held) { if (held[index] === task) held.remove(index) }
    /** How much was read, or -1 at the end. */
    fun read(at: Long, into: ByteArray, offset: Int, length: Int): Int {
        if (at >= size || at < 0) return -1
        if (length == 0) return 0
        val index = at / piece; val (task, mine) = task(index); if (mine) task.run()
        val bytes = try { task.get() } catch (e: ExecutionException) { forget(index, task); throw e.cause as? IOException ?: IOException(e.cause) }
        if (ahead != null && (index + 1) * piece < size) task(index + 1).let { (next, fresh) -> if (fresh) ahead { next.run(); try { next.get() } catch (_: Exception) { forget(index + 1, next) } } }
        val start = (at - index * piece).toInt(); val n = minOf(length, bytes.size - start); if (n <= 0) return -1
        bytes.copyInto(into, offset, start, start + n); return n
    }
    companion object { const val PIECE = 256L * 1024 }
}
internal class DriveSource(c: DriveClient, private val item: Item, piece: Long = Pieces.PIECE) : MediaDataSource() {
    private val beside = Executors.newSingleThreadExecutor()
    @Volatile private var tag: String? = null
    /** The last piece could not be read. Android may take that for the end of the file. */
    @Volatile var broken = false; private set
    @Volatile private var closed = false
    private val pieces = Pieces(item.size ?: 0, piece, { work -> try { beside.execute(work) } catch (_: RejectedExecutionException) { } }) { from, length ->
        if (closed) throw IOException("closed")
        try { c.piece(item, from, length, tag).let { (t, b) -> tag = t; broken = false; b } } catch (e: DriveFailure) { broken = true; throw IOException(e.message, e) }
    }
    override fun getSize() = item.size ?: -1
    override fun readAt(position: Long, buffer: ByteArray, offset: Int, size: Int): Int { if (closed) throw IOException("closed"); return pieces.read(position, buffer, offset, size) }
    override fun close() { closed = true; beside.shutdownNow() }
}
internal class FileSource(file: File) : MediaDataSource() {
    private val from = RandomAccessFile(file, "r")
    override fun getSize() = from.length()
    @Synchronized override fun readAt(position: Long, buffer: ByteArray, offset: Int, size: Int): Int { if (size == 0) return 0; from.seek(position); return from.read(buffer, offset, size) }
    override fun close() = from.close()
}
/** For somebody else who reads along: Android closes what it was given, which must not take it from the player. */
private class Along(private val of: MediaDataSource) : MediaDataSource() {
    override fun getSize() = of.size
    override fun readAt(position: Long, buffer: ByteArray, offset: Int, size: Int) = of.readAt(position, buffer, offset, size)
    override fun close() { }
}
/** Minutes and seconds, with hours only if there are any. */
internal fun clock(millis: Long): String { val s = (millis / 1000).coerceAtLeast(0); return if (s >= 3600) "%d:%02d:%02d".format(s / 3600, s / 60 % 60, s % 60) else "%d:%02d".format(s / 60, s % 60) }
internal enum class Sound(val sign: String, val from: Long, val to: Long) { Music("music", 0xFFCF3678, 0xFF8F3EC2), Recording("microphone", 0xFFC46010, 0xFFC7342B), Book("book", 0xFF2E8A3B, 0xFF0E8060), Talk("radio", 0xFF6D48CC, 0xFF4A4FC6) }
/** What kind of sound it is, as far as the name and the folder say so. */
internal fun soundOf(name: String, folders: List<String>): Sound {
    val words = (folders.takeLast(1) + name.substringBeforeLast('.')).joinToString(" ").lowercase().split(Regex("[^\\p{L}0-9]+")).toSet()
    fun any(text: String) = text.split(' ').any { it in words }
    return if (any("recording recordings voice memo memos dictation interview story")) Sound.Recording else if (any("audiobook audiobooks chapter chapters book books")) Sound.Book else if (any("podcast podcasts episode radio talk talks")) Sound.Talk else Sound.Music
}

internal class Player(private val app: Application, private val flow: Flow) {
    companion object { const val TOGGLE = "com.goreecloud.drive.TOGGLE"; const val NEXT = "com.goreecloud.drive.NEXT"; const val STOP = "com.goreecloud.drive.STOP"; const val NOTICE = 2; private const val CHANNEL = "playing" }
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    var now by mutableStateOf<Item?>(null); internal set
    var playing by mutableStateOf(false); internal set
    var loading by mutableStateOf(false); internal set
    var at by mutableLongStateOf(0L); internal set
    var length by mutableLongStateOf(0L); internal set
    /** Why it stopped by itself. The screen shows it and takes it away. */
    var trouble by mutableStateOf<String?>(null)
    private var title = ""; private var artist = ""
    private var list by mutableStateOf<List<Item>>(emptyList())
    private var media: MediaPlayer? = null
    private var source: MediaDataSource? = null
    private var session: MediaSession? = null
    private var clock: Job? = null
    /** It was silenced for a call or another app and goes on after it. */
    private var resumes = false
    private val audio = app.getSystemService(AudioManager::class.java)
    private val sound = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build()
    private val focus = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN).setAudioAttributes(sound).setOnAudioFocusChangeListener { change -> when (change) {
        AudioManager.AUDIOFOCUS_LOSS -> { resumes = false; pause() }
        AudioManager.AUDIOFOCUS_LOSS_TRANSIENT -> { val was = playing; pause(); resumes = was }
        AudioManager.AUDIOFOCUS_GAIN -> if (resumes) { resumes = false; resume() }
    } }.build()
    /** The headphones were pulled out: nothing plays on loudly. */
    private val unplugged = object : BroadcastReceiver() { override fun onReceive(context: Context, intent: Intent) { if (intent.action == AudioManager.ACTION_AUDIO_BECOMING_NOISY) pause() } }
    private var listening = false

    val hasNext: Boolean get() = list.indexOfFirst { it.id == now?.id }.let { it >= 0 && it < list.size - 1 }
    fun play(items: List<Item>, item: Item) { if (now?.id == item.id && media != null && !loading) { toggle(); return }; list = items.ifEmpty { listOf(item) }; begin(item) }
    fun toggle() { resumes = false; if (playing) pause() else resume() }
    fun next() { val n = list.indexOfFirst { it.id == now?.id }; if (n >= 0 && n < list.size - 1) begin(list[n + 1]) }
    private fun before() { val n = list.indexOfFirst { it.id == now?.id }; if (at > 4000 || n <= 0) seek(0) else begin(list[n - 1]) }
    fun seek(to: Long) { val m = media ?: return; if (loading) return; m.seekTo(to, MediaPlayer.SEEK_CLOSEST); at = to; tell() }

    private fun free() { clock?.cancel(); media?.let { m -> media = null; m.setOnErrorListener(null); m.setOnCompletionListener(null); val s = source; source = null
        // It may wait for an answer of the server, so not on the thread of the screen.
        scope.launch(Dispatchers.IO) { try { s?.close(); m.release() } catch (_: Exception) { } } } }
    private fun begin(item: Item) {
        free(); now = item; at = 0; length = 0; playing = false; loading = true; trouble = null; title = item.name.substringBeforeLast('.'); artist = ""
        val c = flow.session?.client ?: return stop()
        val from = try { flow.file(item, true)?.let(::FileSource) ?: DriveSource(c, item) } catch (_: IOException) { return failed() }
        source = from
        val m = MediaPlayer(); media = m
        try {
            m.setAudioAttributes(sound); m.setWakeMode(app, PowerManager.PARTIAL_WAKE_LOCK)
            m.setOnPreparedListener { if (media === m) { length = m.duration.toLong().coerceAtLeast(0); loading = false; resume() } }
            m.setOnCompletionListener { if (media === m) { if ((from as? DriveSource)?.broken == true) failed() else if (hasNext) next() else { pause(); at = 0; m.seekTo(0) } } }
            m.setOnErrorListener { _, _, _ -> if (media === m) failed(); true }
            m.setDataSource(from); m.prepareAsync()
        } catch (_: Exception) { failed(); return }
        open(); tell(); serve()
        // Who made it, if the file says so.
        scope.launch {
            val said = try { runInterruptible(Dispatchers.IO) { MediaMetadataRetriever().run { try { setDataSource(Along(from)); extractMetadata(MediaMetadataRetriever.METADATA_KEY_TITLE) to extractMetadata(MediaMetadataRetriever.METADATA_KEY_ARTIST) } finally { release() } } } } catch (_: Exception) { null }
            if (source === from && said != null) { said.first?.trim()?.takeIf { it.isNotEmpty() }?.let { title = it.take(200) }; said.second?.trim()?.let { artist = it.take(200) }; tell(); serve() }
        }
    }
    private fun failed() { val name = now?.name ?: ""; val off = flow.net == Net.None; val lost = (source as? DriveSource)?.broken == true; stop(); trouble = if (off) "No connection. “$name” is not on this phone." else if (lost) "The connection was interrupted while “$name” was playing." else "“$name” could not be played. Another app may be able to open it." }
    private fun resume() {
        val m = media ?: return now?.let(::begin) ?: Unit
        if (loading) return
        if (audio.requestAudioFocus(focus) != AudioManager.AUDIOFOCUS_REQUEST_GRANTED) { trouble = "Another app is using the sound right now."; return }
        try { m.start() } catch (_: IllegalStateException) { return failed() }
        playing = true
        if (!listening) { app.registerReceiver(unplugged, IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY)); listening = true }
        clock?.cancel(); clock = scope.launch { while (true) { try { at = m.currentPosition.toLong() } catch (_: IllegalStateException) { break }; delay(500) } }
        tell(); serve()
    }
    fun pause() {
        val m = media ?: return
        if (playing) try { m.pause(); at = m.currentPosition.toLong() } catch (_: IllegalStateException) { }
        playing = false; clock?.cancel(); unlisten(); tell(); serve()
    }
    private fun unlisten() { if (listening) { listening = false; app.unregisterReceiver(unplugged) } }
    /** Nothing plays any more and nothing of it stays. */
    fun stop() {
        free(); now = null; list = emptyList(); playing = false; loading = false; resumes = false; at = 0; length = 0; unlisten(); audio.abandonAudioFocusRequest(focus)
        session?.release(); session = null; app.stopService(Intent(app, PlayService::class.java)); app.getSystemService(NotificationManager::class.java).cancel(NOTICE)
    }

    // For the buttons of headphones, the locked screen and the notice ----------------------------------

    private fun open() {
        if (session != null) return
        session = MediaSession(app, "Drive").apply {
            setCallback(object : MediaSession.Callback() {
                override fun onPlay() { resumes = false; resume() }
                override fun onPause() { resumes = false; pause() }
                override fun onSkipToNext() = next()
                override fun onSkipToPrevious() = before()
                override fun onSeekTo(pos: Long) = seek(pos)
                override fun onStop() = stop()
            })
            isActive = true
        }
    }
    private fun tell() {
        val s = session ?: return
        s.setMetadata(MediaMetadata.Builder().putString(MediaMetadata.METADATA_KEY_TITLE, title).putString(MediaMetadata.METADATA_KEY_ARTIST, artist).putLong(MediaMetadata.METADATA_KEY_DURATION, if (length > 0) length else -1).build())
        s.setPlaybackState(PlaybackState.Builder().setActions(PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_PLAY_PAUSE or PlaybackState.ACTION_SEEK_TO or PlaybackState.ACTION_STOP or PlaybackState.ACTION_SKIP_TO_PREVIOUS or (if (hasNext) PlaybackState.ACTION_SKIP_TO_NEXT else 0))
            .setState(if (loading) PlaybackState.STATE_BUFFERING else if (playing) PlaybackState.STATE_PLAYING else PlaybackState.STATE_PAUSED, at, if (playing) 1f else 0f).build())
    }
    private fun serve() {
        if (now == null) return
        if (playing || loading) try { app.startForegroundService(Intent(app, PlayService::class.java)) } catch (_: RuntimeException) { }
        else app.startService(Intent(app, PlayService::class.java))
    }
    fun notice(): Notification {
        val m = app.getSystemService(NotificationManager::class.java)
        if (m.getNotificationChannel(CHANNEL) == null) m.createNotificationChannel(NotificationChannel(CHANNEL, "Playing", NotificationManager.IMPORTANCE_LOW).apply { description = "While music or a recording plays."; setShowBadge(false) })
        val flags = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        fun act(icon: Int, label: String, what: String) = Notification.Action.Builder(Icon.createWithResource(app, icon), label, PendingIntent.getService(app, 0, Intent(app, PlayService::class.java).setAction(what), flags)).build()
        val style = Notification.MediaStyle().setShowActionsInCompactView(*(if (hasNext) intArrayOf(0, 1) else intArrayOf(0))); session?.let { style.setMediaSession(it.sessionToken) }
        return Notification.Builder(app, CHANNEL).setSmallIcon(R.drawable.playing).setContentTitle(title).setContentText(artist.ifEmpty { "Drive" }).setStyle(style).setVisibility(Notification.VISIBILITY_PRIVATE).setOnlyAlertOnce(true).setOngoing(playing)
            .setCategory(Notification.CATEGORY_TRANSPORT).setContentIntent(PendingIntent.getActivity(app, 1, Intent(app, DriveActivity::class.java), flags)).setDeleteIntent(PendingIntent.getService(app, 0, Intent(app, PlayService::class.java).setAction(STOP), flags))
            .addAction(if (playing || loading) act(R.drawable.pause, "Pause", TOGGLE) else act(R.drawable.play, "Play", TOGGLE)).apply { if (hasNext) addAction(act(R.drawable.next, "Next", NEXT)) }.build()
    }
}
class PlayService : Service() {
    private val player get() = (application as DriveApplication).player
    override fun onBind(intent: Intent?): IBinder? = null
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) { Player.TOGGLE -> player.toggle(); Player.NEXT -> player.next(); Player.STOP -> player.stop() }
        try {
            if (Build.VERSION.SDK_INT >= 29) startForeground(Player.NOTICE, player.notice(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK) else startForeground(Player.NOTICE, player.notice())
        } catch (_: RuntimeException) { stopSelf(); return START_NOT_STICKY }
        // Paused: the notice stays, but it can be swiped away and Android may end Drive.
        if (player.now == null) { stopForeground(STOP_FOREGROUND_REMOVE); stopSelf() } else if (!player.playing && !player.loading) stopForeground(STOP_FOREGROUND_DETACH)
        return START_NOT_STICKY
    }
    /** Drive was swiped away from the recent apps. */
    override fun onTaskRemoved(rootIntent: Intent?) { if (!player.playing) player.stop() }
}

@Composable internal fun Cover(name: String, folders: List<String>, size: Dp) { val s = remember(name, folders) { soundOf(name, folders) }
    Box(Modifier.size(size).background(Brush.linearGradient(listOf(Color(s.from), Color(s.to))), RoundedCornerShape(size * .28f)), Alignment.Center) { Sign(Glyph.sign(s.sign), size * .52f, Color.White) } }
/** What plays now. Swiping it away ends it. */
@Composable internal fun MiniPlayer(player: Player) {
    val item = player.now ?: return
    key(item.id) {
        val swipe = rememberSwipeToDismissBoxState()
        SwipeToDismissBox(swipe, { }, onDismiss = { player.stop() }) {
            val scheme = MaterialTheme.colorScheme; val title = item.name.substringBeforeLast('.')
            Surface(Modifier.fillMaxWidth().widthIn(max = 560.dp).testTag("player").semantics { customActions = listOf(CustomAccessibilityAction("Close the player") { player.stop(); true }) }, RoundedCornerShape(24.dp), scheme.primary, scheme.onPrimary, shadowElevation = 6.dp) {
                Column {
                    Row(Modifier.heightIn(min = 68.dp).padding(start = 12.dp, end = 6.dp, top = 9.dp, bottom = 7.dp), verticalAlignment = Alignment.CenterVertically) {
                        Cover(item.name, item.path.orEmpty(), 46.dp)
                        Column(Modifier.weight(1f).padding(horizontal = 12.dp)) {
                            Text(title, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text(if (player.loading) "One moment…" else "${clock(player.at)} of ${clock(player.length)}", style = MaterialTheme.typography.bodyMedium, maxLines = 1)
                        }
                        IconButton({ player.toggle() }, enabled = !player.loading) { Sign(if (player.playing || player.loading) Glyph.pause else Glyph.play, 27.dp, label = if (player.playing || player.loading) "Pause" else "Play") }
                        IconButton({ player.next() }, enabled = player.hasNext) { Sign(Glyph.skip, 25.dp, label = "Next") }
                    }
                    if (player.loading) LinearProgressIndicator(Modifier.fillMaxWidth().height(4.dp), scheme.onPrimary, scheme.onPrimary.copy(alpha = .25f))
                    else LinearProgressIndicator({ if (player.length > 0) (player.at.toFloat() / player.length).coerceIn(0f, 1f) else 0f }, Modifier.fillMaxWidth().height(4.dp).semantics { contentDescription = "How far it is" }, scheme.onPrimary, scheme.onPrimary.copy(alpha = .25f), gapSize = 0.dp, drawStopIndicator = {})
                }
            }
        }
    }
}
