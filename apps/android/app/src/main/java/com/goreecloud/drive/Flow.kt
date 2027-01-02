// SPDX-License-Identifier: Apache-2.0
package com.goreecloud.drive

import android.app.Application
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import java.io.File
import java.io.IOException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.runInterruptible
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.withContext

// Everything that goes on without the screen: uploads, saving, and the files that are kept on the phone. There is one Flow
// for the whole app. It also holds the session, because a renewal of it may be valid only once.

internal class Open(val person: String, val http: Http, val tokens: Tokens, val client: DriveClient)

/** A file that the person sends to Drive or saves from it. folder: where it will be. */
internal class Transfer(val name: String, val up: Boolean, val folder: String = "", val size: Long = -1) {
    var progress by mutableStateOf(Progress(0, 0))
    /** Empty while it runs or waits. */
    var result by mutableStateOf("")
    var failed by mutableStateOf(false)
    var running by mutableStateOf(false)
    var paused by mutableStateOf(false)
    var job: Job? = null
    internal var start: () -> Unit = {}
    /** It has the turn. Only one at a time is on its way. */
    @Volatile internal var turn = false
    val open get() = result.isEmpty()
    val mark: Badge get() { val p = progress; val part = if (p.total > 0) p.done.toFloat() / p.total else 0f
        return when {
            failed -> Badge(State.Bad, why = result); !open -> Badge(State.Phone, 1f)
            paused -> Badge(State.Stop, part, done = p.done, total = p.total)
            running && p.waiting -> Badge(State.Wait, part, "Waiting for a connection", p.done, p.total)
            running -> Badge(if (up) State.Up else State.Down, part, done = p.done, total = p.total)
            else -> Badge(State.Wait, why = "Waiting for its turn", total = size.coerceAtLeast(0))
        } }
}
/** What is under way together. */
internal class Under(val moving: Int, val waiting: Int, val bad: Int, val files: Int, val done: Long, val total: Long)

internal class Flow(private val app: Application) {
    companion object {
        /** Only for made-up data: the connection that is assumed. */
        var fixed: Net? = null
        const val PAUSE = "com.goreecloud.drive.PAUSE"; const val SHOW = "com.goreecloud.drive.SYNCING"
        private const val CHANNEL = "syncing"; const val NOTICE = 1; private const val OFTEN = 1; private const val SOON = 2
        private const val DAY = 86_400_000L
    }
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val keep = Keep(File(app.filesDir, "kept"))
    private var choices: Choices? = null
    var session: Open? = null; private set
    /** The screens, as long as there are any. */
    var ended: (String) -> Unit = {}
    var landed: (String) -> Unit = {}

    var net by mutableStateOf(Net.None); private set
    var marks by mutableStateOf<Map<String, Badge>>(emptyMap()); private set
    var kept by mutableStateOf<List<Kept>>(emptyList()); private set
    var wifiOnly by mutableStateOf(true); private set
    /** When everything that is kept was last compared with Drive. */
    var checkedAt by mutableStateOf(0L); private set
    val transfers = mutableStateListOf<Transfer>()

    private var loaded: Job? = null
    private var reader: Job? = null
    private var loader: Job? = null
    private var ticker: Job? = null
    private var retry: Job? = null
    private val running = HashMap<String, Job>()
    private val turns = Semaphore(1)
    private var wantAll = false
    private var more = false
    private var again = false
    private var broken = false
    @Volatile private var dirty = false
    private var serving = false
    private var busySince = 0L

    init {
        net = fixed ?: try { val m = app.getSystemService(ConnectivityManager::class.java); kind(m.getNetworkCapabilities(m.activeNetwork)) } catch (_: RuntimeException) { Net.Free }
        if (fixed == null) try {
            app.getSystemService(ConnectivityManager::class.java).registerDefaultNetworkCallback(object : ConnectivityManager.NetworkCallback() {
                override fun onCapabilitiesChanged(network: Network, with: NetworkCapabilities) = now(kind(with))
                override fun onLost(network: Network) = now(Net.None)
            }, Handler(Looper.getMainLooper()))
        } catch (_: RuntimeException) { }
    }
    private fun kind(c: NetworkCapabilities?) = if (c == null || !c.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)) Net.None else if (c.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED)) Net.Free else Net.Metered
    internal fun now(next: Net) {
        if (net == next) return
        net = next; halt()
        if (next != Net.None) { look(System.currentTimeMillis() - checkedAt > 600_000); load() }
        changed()
    }
    private suspend fun <T> io(block: () -> T): T = runInterruptible(Dispatchers.IO) { block() }

    // The session -------------------------------------------------------------------------------

    fun join(outside: Parts, provider: Provider?, account: Account): Open {
        val person = account.origin + " " + account.subject
        session?.takeIf { provider == null && it.person == person && it.tokens.alive && (it.http === outside.http || it.http is OkHttp && outside.http is OkHttp) }?.let { look(); return it }
        val tokens = Tokens(SignIn(outside.http), provider, account, { outside.vault.keep(it) })
        val open = Open(person, outside.http, tokens, DriveClient(java.net.URI(account.origin), outside.http, tokens))
        session = open; choices = outside.choices; wifiOnly = outside.choices.wifiOnly
        val before = loaded
        loaded = scope.launch { before?.join(); withContext(Dispatchers.IO) { keep.load(person) } }
        scope.launch { ready(); publish(); plan(); look() }
        return open
    }
    /** chosen: the person signs out, and nothing stays on the phone. Otherwise the same person finds it again after signing in. */
    fun leave(chosen: Boolean) {
        session = null; retry?.cancel(); reader?.cancel(); loader?.cancel(); transfers.forEach { it.job?.cancel() }; transfers.clear()
        val before = loaded; val busy = listOfNotNull(reader, loader)
        marks = emptyMap(); kept = emptyList()
        loaded = scope.launch { before?.join(); busy.forEach { it.join() }; withContext(Dispatchers.IO) { if (chosen) keep.wipe() else keep.save() }; marks = emptyMap(); kept = emptyList(); plan() }
        changed()
    }
    suspend fun ready() { loaded?.join() }

    // Files that are kept -----------------------------------------------------------------------

    // What was asked for before signing out must not be done after it.
    fun know(spaces: List<Space>) { val asked = session; scope.launch { ready(); if (session !== asked) return@launch; keep.know(spaces.map { it.copy(used = null, total = null) }); withContext(Dispatchers.IO) { keep.save() } } }
    val spaces: List<Space> get() = keep.spaces
    val nothing: Boolean get() = keep.empty
    fun isRoot(item: Item) = keep.isRoot(item.id)
    fun rootOf(item: Item): Item? = keep.rootOf(item.id)
    fun spaceOf(id: String) = keep.spaceOf(id)
    fun tops() = keep.tops()
    fun children(id: String) = keep.children(id)
    fun file(item: Item, fresh: Boolean) = if (item.version == null && item.kind == Kind.File) keep.file(item, fresh) else null

    private fun act(change: () -> Unit) { val asked = session; scope.launch { ready(); if (session !== asked || asked == null) return@launch; withContext(Dispatchers.IO) { change(); keep.save() }; halt(); look(false); load(); plan(); changed() } }
    fun add(items: List<Pair<Item, Space>>) = act { for ((i, s) in items) keep.add(i, s) }
    fun remove(ids: List<String>) = act { ids.forEach(keep::remove) }
    fun pause(id: String, on: Boolean) = act { keep.pause(id, on) }
    fun anyway(id: String) = act { keep.anyway(id) }
    fun tryAgain(id: String) = act { keep.again(id) }
    fun pauseAll(on: Boolean) { for (t in transfers) if (t.open) t.paused = on; act { keep.pauseAll(on) } }
    fun onlyWiFi(on: Boolean) { wifiOnly = on; choices?.wifiOnly = on; act {} }
    /** The list of a folder came from Drive. What is newer there than here is fetched soon. */
    fun seen(items: List<Item>) { if (!keep.empty && items.any { i -> keep.item(i.id)?.let { it.edition != i.edition } == true }) look() }

    /** all: also what is complete as far as is known. */
    fun look(all: Boolean = true) {
        if (session == null) return
        if (all) wantAll = true
        if (reader?.isActive == true) { more = true; return }
        reader = scope.launch { ready(); if (!keep.empty) try { read() } finally { changed() } }
    }
    private suspend fun read() {
        do {
            more = false; val all = wantAll; wantAll = false
            for (id in keep.toCheck(all)) {
                val c = session?.client ?: return
                if (net == Net.None) return
                try { changed(); io { keep.check(c, id) } }
                catch (e: DriveFailure) { when (e.code) { "session" -> { ended(e.message.orEmpty()); return }; "network", "stale" -> { later(); return }; else -> keep.trouble(id, e.message.orEmpty()) } }
                load()
            }
            if (all) checkedAt = System.currentTimeMillis()
        } while (more || wantAll)
    }
    private fun later() { if (retry?.isActive != true) retry = scope.launch { delay(60_000); retry = null; look(false); load() } }
    private fun halt() { for ((id, job) in running.toMap()) if (keep.halted(id, net, wifiOnly)) job.cancel() }
    private fun load() {
        if (session == null) return
        keep.renew(); again = true
        if (loader?.isActive == true) return
        loader = scope.launch { ready(); try { while (again) { again = false; broken = false; download() } } finally { changed() } }
    }
    private suspend fun download() {
        var reread = false
        coroutineScope { repeat(3) { launch {
            while (!broken && net != Net.None) {
                val c = session?.client ?: break
                val item = keep.next(net, wifiOnly) ?: break
                val job = launch(start = CoroutineStart.LAZY) {
                    try { if (!io { keep.fetch(c, item) { dirty = true } }) reread = true }
                    catch (e: DriveFailure) { broken = true; if (e.code == "session") ended(e.message.orEmpty()) else later() }
                }
                running[item.id] = job; changed(); job.join(); running.remove(item.id)
                if (job.isCancelled && !keep.halted(item.id, net, wifiOnly)) again = true
            }
        } } }
        if (reread) look(false)
    }

    // Uploading and saving ------------------------------------------------------------------------

    /** One after another, in the order in which they were asked for. action gets a function to tell how far it is, which also waits while it is paused. */
    fun transfer(t: Transfer, done: () -> Unit = {}, action: (DriveClient, (Progress) -> Unit) -> Unit) {
        transfers += t
        t.start = {
            t.result = ""; t.failed = false; t.progress = Progress(0, 0); t.paused = false
            t.job = scope.launch {
                try {
                    snapshotFlow { t.paused }.first { !it }
                    turns.acquire(); t.turn = true
                    val c = session?.client ?: throw CancellationException()
                    t.running = true; changed()
                    io { action(c) { p -> t.progress = p; dirty = true; hold(t) } }
                    t.result = if (t.up) "Uploaded" else "Saved"; done()
                } catch (e: CancellationException) { t.failed = true; t.result = "Cancelled"; done(); throw e }
                catch (e: DriveFailure) { t.failed = true; t.result = e.message.orEmpty(); if (e.code == "session") ended(t.result) }
                catch (_: IOException) { t.failed = true; t.result = "The file could not be read or written on this phone." }
                catch (_: SecurityException) { t.failed = true; t.result = "This file may not be opened any more. Choose it again." }
                finally {
                    t.running = false; if (t.turn) { t.turn = false; turns.release() }
                    if (t.up && transfers.none { it.up && it.open && it.folder == t.folder }) landed(t.folder)
                    changed()
                }
            }
        }
        t.start(); changed()
    }
    /** Runs on the thread of the transfer. A paused one lets the others go first. */
    private fun hold(t: Transfer) {
        if (!t.paused) return
        t.turn = false; turns.release()
        while (t.paused) Thread.sleep(200)
        runBlocking { turns.acquire() }; t.turn = true
    }
    fun cancel(t: Transfer) { if (!t.open) transfers -= t else { t.failed = true; t.result = "Cancelled"; t.paused = false; t.job?.cancel() } }
    fun tryAgain(t: Transfer) { if (!t.open) t.start() }
    fun clearDone() { transfers.removeAll { !it.open } }

    // Telling how it goes ---------------------------------------------------------------------------

    private val active get() = reader?.isActive == true || loader?.isActive == true || transfers.any { it.open && !it.paused }
    private fun changed() {
        dirty = true
        if (ticker?.isActive != true) ticker = scope.launch {
            var turn = 0
            do {
                if (dirty) { dirty = false; publish() }
                serve()
                if (turn++ % 8 == 7 || !active) withContext(Dispatchers.IO) { keep.save() }
                if (active) delay(500)
            } while (dirty || active)
            serve(); plan()
        }
    }
    private suspend fun publish() {
        if (session == null) return
        val (m, k) = withContext(Dispatchers.Default) { keep.marks(net, wifiOnly).let { it to keep.kept(it) } }
        if (session != null) { marks = m; kept = k }
    }
    fun under(): Under {
        val open = transfers.filter { it.open || it.failed }.map { it.mark } ; val all = kept.map { it.mark }.filter { it.state != State.Phone } + open
        val going = all.filter { it.moving }
        return Under(going.size, all.count { it.state == State.Wait || it.state == State.Stop }, all.count { it.state == State.Bad }, going.sumOf { (it.files - it.filesDone).coerceAtLeast(1) }, going.sumOf { it.done }, going.sumOf { it.total })
    }
    /** A notice stays while files are on their way, so that Android lets them finish. */
    private fun serve() {
        val busy = running.isNotEmpty() || transfers.any { it.running && !it.paused }
        if (!busy) { busySince = 0; if (serving) { serving = false; app.stopService(Intent(app, FlowService::class.java)) }; return }
        if (busySince == 0L) busySince = System.currentTimeMillis()
        if (serving) app.getSystemService(NotificationManager::class.java).notify(NOTICE, notice())
        // What is done at once needs no notice.
        else if (System.currentTimeMillis() - busySince > 1200) try { app.startForegroundService(Intent(app, FlowService::class.java)); serving = true } catch (_: RuntimeException) { busySince = Long.MAX_VALUE / 2 }
    }
    fun stopped() { serving = false; busySince = Long.MAX_VALUE / 2 }
    fun notice(): Notification {
        val m = app.getSystemService(NotificationManager::class.java)
        if (m.getNotificationChannel(CHANNEL) == null) m.createNotificationChannel(NotificationChannel(CHANNEL, "Syncing", NotificationManager.IMPORTANCE_LOW).apply { description = "While files are on their way."; setShowBadge(false) })
        val u = under(); val flags = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        // No names: this can be seen on the locked screen.
        return Notification.Builder(app, CHANNEL).setSmallIcon(R.drawable.syncing).setContentTitle(if (u.files <= 1) "1 file is on its way" else "${u.files} files are on their way")
            .setContentText(if (u.total > 0) "${formatSize(u.done)} of ${formatSize(u.total)}" else "One moment…").setProgress(1000, if (u.total > 0) (u.done * 1000 / u.total).toInt() else 0, u.total <= 0)
            .setOngoing(true).setOnlyAlertOnce(true).setCategory(Notification.CATEGORY_PROGRESS).setContentIntent(PendingIntent.getActivity(app, 0, Intent(app, DriveActivity::class.java).setAction(SHOW), flags))
            .addAction(Notification.Action.Builder(null, "Pause", PendingIntent.getService(app, 0, Intent(app, FlowService::class.java).setAction(PAUSE), flags)).build()).build()
    }

    // Without the app being open ----------------------------------------------------------------------

    /** Every few hours everything is compared with Drive, and what waits for Wi-Fi goes on when it is there. */
    private fun plan() {
        val jobs = app.getSystemService(JobScheduler::class.java) ?: return
        val wanted = if (wifiOnly) JobInfo.NETWORK_TYPE_UNMETERED else JobInfo.NETWORK_TYPE_ANY
        fun job(id: Int) = JobInfo.Builder(id, ComponentName(app, FlowJob::class.java)).setRequiredNetworkType(wanted).setPersisted(true)
        @Suppress("DEPRECATION") fun there(id: Int) = jobs.getPendingJob(id)?.networkType
        try {
            if (keep.empty) { jobs.cancel(OFTEN); jobs.cancel(SOON); return }
            if (there(OFTEN) != wanted) jobs.schedule(job(OFTEN).setPeriodic(4 * 3_600_000L).setRequiresBatteryNotLow(true).build())
            if (kept.any { it.mark.state == State.Wait } && !active) { if (there(SOON) != wanted) jobs.schedule(job(SOON).setMinimumLatency(5_000).build()) } else if (there(SOON) != null) jobs.cancel(SOON)
        } catch (_: RuntimeException) { }
    }
    /** What a planned job does. */
    suspend fun background() {
        if (session == null) {
            val outside = DriveModel.parts(app); val account = io { outside.vault.account() }
            if (account == null) { withContext(Dispatchers.IO) { val index = File(app.filesDir, "kept/index.json"); if (index.exists() && System.currentTimeMillis() - index.lastModified() > 7 * DAY) keep.wipe() }; return }
            join(outside, null, account)
        }
        ready(); look(); reader?.join(); load(); loader?.join(); withContext(Dispatchers.IO) { keep.save() }
    }
    fun launch(action: suspend () -> Unit) = scope.launch { action() }
    /** Android ends the time of a job. What was begun is continued in the next one. */
    fun rest() { if (!serving) { reader?.cancel(); loader?.cancel() } }
}

class FlowService : Service() {
    private val flow get() = (application as DriveApplication).flow
    private var awake: PowerManager.WakeLock? = null
    override fun onBind(intent: Intent?): IBinder? = null
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == Flow.PAUSE) flow.pauseAll(true)
        try {
            if (Build.VERSION.SDK_INT >= 29) startForeground(Flow.NOTICE, flow.notice(), ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC) else startForeground(Flow.NOTICE, flow.notice())
            if (awake == null) awake = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "drive:syncing").apply { setReferenceCounted(false); acquire(6 * 3_600_000L) }
        } catch (_: RuntimeException) { flow.stopped(); stopSelf() }
        return START_NOT_STICKY
    }
    /** Android gives such work a limited time each day. */
    override fun onTimeout(startId: Int, fgsType: Int) { flow.stopped(); stopSelf() }
    override fun onDestroy() { awake?.release(); awake = null; super.onDestroy() }
}
class FlowJob : JobService() {
    private val flow get() = (application as DriveApplication).flow
    private var work: Job? = null
    override fun onStartJob(job: JobParameters): Boolean { work = flow.launch { try { flow.background() } finally { jobFinished(job, false) } }; return true }
    override fun onStopJob(job: JobParameters): Boolean { work?.cancel(); flow.rest(); return true }
}
