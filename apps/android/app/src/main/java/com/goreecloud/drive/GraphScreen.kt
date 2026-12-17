// SPDX-License-Identifier: Apache-2.0
package com.goreecloud.drive

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.ui.platform.LocalContext
import android.content.pm.ApplicationInfo
import android.provider.OpenableColumns
import android.net.Uri
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.background
import androidx.compose.ui.graphics.Color
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private data class ExplorerRow(val id: String, val name: String, val description: String, val folder: Boolean, val space: GraphSpace? = null, val downloadable: Boolean = false, val kind: String = "space", val size: Long? = null)

@Composable
internal fun GraphScreen(onIntegrity: () -> Unit) {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val resolver = context.contentResolver
    val debugBuild = context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0
    var testWrites by remember { mutableStateOf(false) }
    var uploadPicking by remember { mutableStateOf(false) }
    var uploadProgress by remember { mutableStateOf<UploadProgress?>(null) }
    var uploadPause by remember { mutableStateOf<AtomicBoolean?>(null) }
    var origin by remember { mutableStateOf("") }
    var token by remember { mutableStateOf("") }
    var session by remember { mutableStateOf<GraphSession?>(null) }
    var request by remember { mutableStateOf<Job?>(null) }
    var currentSpace by remember { mutableStateOf<GraphSpace?>(null) }
    var stack by remember { mutableStateOf<List<FolderStep>>(emptyList()) }
    var rows by remember { mutableStateOf<List<ExplorerRow>>(emptyList()) }
    var listingReady by remember { mutableStateOf(false) }
    var title by remember { mutableStateOf("Spaces") }
    var status by remember { mutableStateOf("Not connected.") }
    var error by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var generation by remember { mutableStateOf(0L) }
    var selectedFile by remember { mutableStateOf<ExplorerRow?>(null) }
    var fingerprint by remember { mutableStateOf("") }
    var verified by remember { mutableStateOf<VerifiedDownload?>(null) }
    var preview by remember(verified) { mutableStateOf<String?>(null) }
    var saving by remember { mutableStateOf(false) }
    var pauseFlag by remember { mutableStateOf<AtomicBoolean?>(null) }
    var resumeAvailable by remember { mutableStateOf(false) }
    var query by remember { mutableStateOf("") }
    var nestedQuery by remember { mutableStateOf("") }
    var nestedReport by remember { mutableStateOf<SubtreeReport?>(null) }
    var searchCancel by remember { mutableStateOf<AtomicBoolean?>(null) }
    var type by remember { mutableStateOf(FolderType.All) }
    var sort by remember { mutableStateOf(FolderSort.Name) }
    var favoritesOnly by remember { mutableStateOf(false) }
    var favorites by remember { mutableStateOf(emptySet<FavoriteKey>()) }
    var folderColors by remember { mutableStateOf(emptyMap<FavoriteKey, FolderColor>()) }
    fun resetLocalFilters() {
        query = ""; type = FolderType.All; sort = FolderSort.Name; favoritesOnly = false
    }
    fun resetFilters() {
        resetLocalFilters()
        nestedQuery = ""; nestedReport = null; searchCancel = null
    }

    fun clearDownload() {
        session?.clearContinuity(); pauseFlag = null; resumeAvailable = false
        selectedFile = null; fingerprint = ""; verified = null
    }
    fun disconnect(message: String = "Disconnected.", failed: Boolean = false) {
        generation++
        val hadUpload = session?.uploadState() != null
        uploadPicking = false; uploadProgress = null; uploadPause = null; testWrites = false
        clearDownload(); saving = false; favorites = emptySet(); folderColors = emptyMap(); resetFilters()
        session?.close(); session = null
        request?.cancel(); request = null
        token = ""; origin = ""; rows = emptyList(); listingReady = false; stack = emptyList(); currentSpace = null
        title = "Spaces"; busy = false; status = message + if (hadUpload) " Local upload state discarded; reconcile staged data before retrying." else ""; error = failed
    }
    // Closing the session on navigation or Activity destruction invalidates any delayed response.
    DisposableEffect(session) {
        val active = session
        onDispose { active?.close() }
    }
    fun load(nextSpace: GraphSpace?, nextStack: List<FolderStep>) {
        val active = session ?: return
        if (busy || active.uploadState() != null || !validFolderPath(nextSpace, nextStack)) return
        clearDownload(); resetFilters()
        val operation = ++generation
        busy = true; error = false; rows = emptyList(); listingReady = false; status = "Loading…"
        currentSpace = nextSpace; stack = nextStack
        title = nextStack.lastOrNull()?.name ?: "Spaces"
        request = scope.launch {
            try {
                val loaded = withContext(Dispatchers.IO) {
                    val ioScope = this
                    if (nextSpace == null) active.listSpaces { ioScope.ensureActive() }.map {
                        ExplorerRow(it.id, it.name, "Space", true, it)
                    } else active.listChildren(nextSpace.id, nextStack.last().id) { ioScope.ensureActive() }.map {
                        val description = when (it.kind) {
                            GraphKind.Folder -> "Folder"
                            GraphKind.File -> it.size?.let { size -> "$size bytes" } ?: "File"
                            GraphKind.Other -> "Unsupported item"
                        }
                        ExplorerRow(it.id, it.name, description,
                            it.kind == GraphKind.Folder && nextStack.size < 64 && nextStack.none { step -> step.id == it.id },
                            downloadable = active.canDownload(nextSpace.id, it.id), kind = it.kind.name.lowercase(java.util.Locale.ROOT), size = it.size)
                    }
                }
                if (operation == generation && session === active) {
                    rows = loaded; listingReady = true; status = if (loaded.isEmpty()) "No entries." else "${loaded.size} entries"
                }
            } catch (cancelled: CancellationException) { throw cancelled }
            catch (failure: GraphFailure) {
                if (operation == generation && session === active) {
                    if (failure.code == "session") disconnect("Session expired or closed. Connect again.", true)
                    else { error = true; status = failure.message ?: "Unable to load entries." }
                }
            } catch (_: Exception) {
                if (operation == generation && session === active) { error = true; status = "Unable to load entries." }
            } finally {
                if (operation == generation && session === active) busy = false
            }
        }
    }

    fun searchNested() {
        val active = session ?: return
        val space = currentSpace ?: return
        val folder = stack.lastOrNull() ?: return
        if (busy || active.uploadState() != null || !listingReady || nestedQuery.isBlank()) return
        val term = nestedQuery
        val cancelled = AtomicBoolean(false)
        val operation = ++generation
        clearDownload(); nestedReport = null; searchCancel = cancelled
        busy = true; error = false; status = "Searching nested folders…"
        request = scope.launch {
            try {
                val report = withContext(Dispatchers.IO) {
                    val io = this
                    active.searchSubtree(space.id, folder.id, term) {
                        io.ensureActive()
                        if (cancelled.get()) throw GraphFailure("network", "Search cancelled.")
                    }
                }
                if (operation == generation && session === active && !cancelled.get()) {
                    nestedReport = report
                    status = if (report.limited) "Partial search results — limit reached."
                        else "Search complete: ${report.results.size} matches."
                } else if (operation == generation && session === active) status = "Search cancelled."
            } catch (cancel: CancellationException) { throw cancel }
            catch (failure: GraphFailure) {
                if (operation == generation && session === active) {
                    if (failure.code == "session") disconnect("Session expired or closed. Connect again.", true)
                    else { error = !cancelled.get(); status = if (cancelled.get()) "Search cancelled." else failure.message ?: "Search failed." }
                }
            } catch (_: Exception) {
                if (operation == generation && session === active) { error = true; status = "Search failed." }
            } finally {
                if (operation == generation && session === active) { searchCancel = null; busy = false }
            }
        }
    }

    fun verifySelected(resumable: Boolean = false) {
        val active = session ?: return
        val selected = selectedFile ?: return
        val space = currentSpace ?: return
        if (busy || active.uploadState() != null) return
        val expected = fingerprint
        val operation = ++generation
        val pause = if (resumable) AtomicBoolean(false) else null
        pauseFlag = pause; resumeAvailable = false
        verified = null; busy = true; error = false; status = "Downloading and verifying…"
        request = scope.launch {
            try {
                val result = withContext(Dispatchers.IO) {
                    val io = this
                    if (pause == null) active.downloadVerified(space.id, selected.id, expected) { io.ensureActive() }
                    else active.resumeVerified(space.id, selected.id, expected,
                        onProgress = { progress ->
                            scope.launch {
                                if (operation == generation && session === active && pauseFlag === pause && busy)
                                    status = "Drive Continuity: " + progress.received + " / " + progress.total + " bytes"
                            }
                        }, paused = { pause.get() }, checkActive = { io.ensureActive() })
                }
                if (operation == generation && session === active && selectedFile === selected) {
                    verified = result; status = "Verified ${result.size} bytes. Ready to save."
                }
            } catch (cancelled: CancellationException) { throw cancelled }
            catch (failure: GraphFailure) {
                if (operation == generation && session === active) {
                    if (failure.code == "session") disconnect("Session expired or closed. Connect again.", true)
                    else {
                        resumeAvailable = resumable && failure.code == "network"
                        error = true; status = failure.message ?: "Download failed."
                    }
                }
            } catch (_: Exception) {
                if (operation == generation && session === active) { error = true; status = "Download failed." }
            } finally {
                if (operation == generation && session === active) { pauseFlag = null; busy = false }
            }
        }
    }
    val saveDocument = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/octet-stream")) { uri ->
        val result = verified
        val active = session
        if (saving && result != null && active != null) {
            if (uri == null) {
                saving = false; busy = false; status = "Save cancelled. Verified file is still available."
            } else {
                val operation = ++generation
                status = "Saving and verifying destination…"
                request = scope.launch {
                    try {
                        withContext(Dispatchers.IO) {
                            val io = this
                            if (uri.scheme != "content") throw IllegalStateException("Unsupported provider URI")
                            result.saveAndVerify(
                                openOutput = { resolver.openOutputStream(uri, "wt") },
                                openInput = { resolver.openInputStream(uri) },
                                checkActive = { io.ensureActive() }
                            )
                        }
                        if (operation == generation && session === active) {
                            clearDownload(); status = "Saved and verified: destination size and SHA-256 match."; error = false
                        }
                    } catch (cancelled: CancellationException) { throw cancelled }
                    catch (failure: GraphFailure) {
                        if (operation == generation && session === active) {
                            error = true
                            status = if (failure.code == "save-readback")
                                "Saved content unconfirmed: " + (failure.message ?: "Readback failed.") + " Check the destination before retrying."
                            else "Save failed. The selected provider may contain an incomplete file."
                        }
                    }
                    catch (_: Exception) {
                        if (operation == generation && session === active) {
                            error = true; status = "Save failed. The selected provider may contain an incomplete file."
                        }
                    } finally {
                        if (operation == generation && session === active) { saving = false; busy = false }
                    }
                }
            }
        }
    }

    fun performUpload(mode: String, uri: Uri? = null) {
        val active = session ?: return
        val space = currentSpace ?: return
        val folder = stack.lastOrNull() ?: return
        if (busy || (mode == "start" && !active.canUpload(space.id, folder.id))) return
        val operation = ++generation
        clearDownload(); resetFilters()
        val pause = AtomicBoolean(false)
        uploadPause = if (mode == "cancel") null else pause
        busy = true; error = false; status = "Preparing test upload…"
        request = scope.launch {
            try {
                val result = withContext(Dispatchers.IO) {
                    val io = this
                    val guard = {
                        io.ensureActive()
                        if (pause.get()) throw GraphFailure("network", "Upload paused. Resume to check the server offset.")
                    }
                    val progress: (UploadProgress) -> Unit = { value ->
                        scope.launch {
                            if (operation == generation && session === active && busy) {
                                uploadProgress = value
                                status = if (value.phase == "verify") "Verifying stored content…" else "${value.received} / ${value.total} bytes"
                            }
                        }
                    }
                    when (mode) {
                        "cancel" -> { active.cancelUpload(guard); null }
                        "resume" -> active.resumeUpload(progress, guard)
                        else -> {
                            if (uri?.scheme != "content") throw GraphFailure("invalid", "Unsupported document provider.")
                            val name = resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
                                if (cursor.moveToFirst() && !cursor.isNull(0)) cursor.getString(0) else null
                            } ?: throw GraphFailure("invalid", "File name unavailable.")
                            uploadName(name)
                            val bytes = resolver.openInputStream(uri)?.use { readUpload(it, guard) }
                                ?: throw GraphFailure("invalid", "File unavailable.")
                            try { active.startUpload(space.id, folder.id, name, bytes, progress, guard) }
                            finally { bytes.fill(0) }
                        }
                    }
                }
                if (operation == generation && session === active) {
                    val outcome = if (result == null) "Staged upload cancelled." else "Uploaded and SHA-256 verified: ${result.name}"
                    status = outcome + " Refresh folder to continue."; error = false
                }
            } catch (cancel: CancellationException) { throw cancel }
            catch (failure: GraphFailure) {
                if (operation == generation && session === active) {
                    if (failure.code == "session") disconnect("Session expired or closed. Connect again.", true)
                    else { error = true; status = failure.message ?: "Upload not confirmed." }
                }
            } catch (_: Exception) {
                if (operation == generation && session === active) { error = true; status = "Upload not confirmed. Check the destination." }
            } finally {
                if (operation == generation && session === active) {
                    uploadPause = null; uploadProgress = active.uploadState(); busy = false
                    if (uploadProgress == null && !active.canUpload(space.id, folder.id)) { rows = emptyList(); listingReady = false }
                }
            }
            // Preserve the outcome and require an explicit refresh to re-admit writes.
        }
    }
    val pickUpload = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uploadPicking) {
            uploadPicking = false; busy = false
            if (uri == null) status = "File selection cancelled."
            else performUpload("start", uri)
        }
    }
    val uploadPending = uploadProgress != null
    val navigationEnabled = !busy && !uploadPending
    val filtersEnabled = navigationEnabled && listingReady
    val visibleRows = remember(rows, query, type, sort, favoritesOnly, favorites, currentSpace, folderColors) {
        val byId = rows.associateBy { it.id }
        organizeItems(rows.map { OrganizeItem(it.id, it.name, it.kind, it.size) }, query, type, sort,
            favoritesOnly, favorites, currentSpace?.id ?: "", folderColors).mapNotNull { byId[it.id] }
    }
    val summary = remember(visibleRows) {
        summarizeListing(visibleRows.map { OrganizeItem(it.id, it.name, it.kind, it.size) })
    }
    val pathScroll = rememberScrollState()
    LaunchedEffect(stack, currentSpace) { pathScroll.scrollTo(pathScroll.maxValue) }
    Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
        LazyColumn(
            modifier = Modifier.safeDrawingPadding().fillMaxSize(),
            contentPadding = PaddingValues(24.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp)
        ) {
            item {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text("GoreeCloud Drive", style = MaterialTheme.typography.titleLarge)
                    TextButton(enabled = !saving && !uploadPicking, onClick = { disconnect(); onIntegrity() }) { Text("Integrity") }
                }
                Text("Files", style = MaterialTheme.typography.headlineLarge)
                Text("Development explorer. Test uploads are disabled by default. Connect only to a dedicated test server using a short-lived development token. Production sign-in is not qualified. Verified downloads require a separately trusted fingerprint.")
            }
            if (session == null) {
                item {
                    OutlinedTextField(
                        value = origin, onValueChange = { if (it.length <= 2048) origin = it },
                        label = { Text("HTTPS server origin") }, placeholder = { Text("https://drive.example.test") },
                        singleLine = true, modifier = Modifier.fillMaxWidth(),
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri)
                    )
                }
                item {
                    OutlinedTextField(
                        value = token, onValueChange = { if (it.length <= 8194) token = it },
                        label = { Text("Development access token") }, singleLine = true,
                        visualTransformation = PasswordVisualTransformation(),
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                        modifier = Modifier.fillMaxWidth(),
                        supportingText = { Text("Memory only. Never use a production token.") }
                    )
                }
                if (debugBuild) item {
                    Row(Modifier.fillMaxWidth()) {
                        Checkbox(checked = testWrites, onCheckedChange = { testWrites = it })
                        Text("Enable test uploads on a disposable HTTPS loopback server only. Never use production credentials or tunnels.")
                    }
                }
                item {
                    Button(enabled = origin.isNotBlank() && token.isNotEmpty(), modifier = Modifier.fillMaxWidth(), onClick = {
                        try {
                            session = GraphSession(origin, token, developmentWrites = debugBuild && testWrites)
                            token = ""; origin = ""
                            load(null, emptyList())
                        } catch (failure: GraphFailure) {
                            token = ""; error = true; status = failure.message ?: "Invalid connection."
                        }
                    }) { Text("Connect") }
                }
            } else {
                item {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        TextButton(enabled = navigationEnabled, onClick = { load(null, emptyList()) }) { Text("Spaces") }
                        TextButton(enabled = navigationEnabled && stack.size > 1, onClick = { ancestorPath(stack, stack.lastIndex - 1)?.let { load(currentSpace, it) } }) { Text("Back") }
                        TextButton(enabled = !saving && !uploadPicking, onClick = { disconnect() }) { Text("Disconnect") }
                    }
                    if (currentSpace != null && stack.isNotEmpty()) {
                        val displayedSession = session
                        val displayedSpace = currentSpace
                        val displayedStack = stack
                        Row(Modifier.fillMaxWidth().horizontalScroll(pathScroll),
                            horizontalArrangement = Arrangement.spacedBy(4.dp),
                            verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
                            TextButton(enabled = navigationEnabled, onClick = {
                                if (session === displayedSession && currentSpace == displayedSpace && stack == displayedStack)
                                    load(null, emptyList())
                            }) { Text("Spaces") }
                            displayedStack.forEachIndexed { index, step ->
                                Text("›", modifier = Modifier.semantics { contentDescription = "Folder separator" })
                                if (index == displayedStack.lastIndex) {
                                    Text("Current folder: " + step.name,
                                        modifier = Modifier.widthIn(max = 240.dp),
                                        style = MaterialTheme.typography.titleSmall)
                                } else {
                                    TextButton(enabled = navigationEnabled, modifier = Modifier.widthIn(max = 240.dp), onClick = {
                                        if (session === displayedSession && currentSpace == displayedSpace && stack == displayedStack)
                                            ancestorPath(stack, index)?.let { load(currentSpace, it) }
                                    }) { Text(step.name) }
                                }
                            }
                        }
                    }
                    Text(title, style = MaterialTheme.typography.headlineSmall)
                    if (currentSpace != null) TextButton(enabled = navigationEnabled, onClick = { load(currentSpace, stack) }) { Text("Refresh folder") }
                }
                if (currentSpace?.let { space -> stack.lastOrNull()?.let { session?.canUpload(space.id, it.id) } } == true || uploadPending) {
                    item {
                        Text("Test upload", style = MaterialTheme.typography.titleMedium)
                        Text("One file, 1 byte–16 MiB. Create-only; no overwrite. Disconnect can leave staged data.")
                        if (!uploadPending) Button(enabled = !busy, modifier = Modifier.fillMaxWidth(), onClick = {
                            uploadPicking = true; busy = true
                            try { pickUpload.launch(arrayOf("*/*")) }
                            catch (_: Exception) { uploadPicking = false; busy = false; error = true; status = "Document picker unavailable." }
                        }) { Text("Select file and upload") }
                        uploadProgress?.let { p ->
                            Text(p.name)
                            Text("${p.received} / ${p.total} bytes · ${p.phase}")
                            LinearProgressIndicator(progress = { p.received.toFloat() / p.total }, modifier = Modifier.fillMaxWidth())
                            if (p.phase in listOf("paused", "verify")) OutlinedButton(enabled = !busy, onClick = { performUpload("resume") }) { Text("Resume / verify upload") }
                            if (p.phase == "paused") OutlinedButton(enabled = !busy, onClick = { performUpload("cancel") }) { Text("Cancel staged upload") }
                        }
                        uploadPause?.let { flag -> TextButton(onClick = { flag.set(true); status = "Pausing after current network operation…" }) { Text("Pause upload") } }
                    }
                }
                item {
                    OutlinedTextField(value = query, onValueChange = { if (it.length <= 256) query = it },
                        enabled = filtersEnabled, singleLine = true, modifier = Modifier.fillMaxWidth(),
                        label = { Text("Search current folder") },
                        supportingText = { Text("Use quoted phrases, -excluded words, color:purple, color:default, ext:pdf, minbytes:100 or maxbytes:1000.") })
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OrganizationMenu("Filter: " + type.label, FolderType.entries.map { it.label }, filtersEnabled) { type = FolderType.entries[it] }
                        OrganizationMenu("Sort: " + sort.label, FolderSort.entries.map { it.label }, filtersEnabled) { sort = FolderSort.entries[it] }
                    }
                    FilterChip(selected = favoritesOnly, onClick = { favoritesOnly = !favoritesOnly },
                        enabled = filtersEnabled, label = { Text("Session favorites only") })
                    if (listingReady) {
                        Column(Modifier.semantics { liveRegion = LiveRegionMode.Polite }) {
                            Text("Viewing " + visibleRows.size + " of " + rows.size + " items")
                            if (currentSpace == null) Text("${summary.spaces} spaces")
                            else {
                                Text("${summary.folders} folders · ${summary.files} files · ${summary.other} unsupported items")
                                Text("${summary.knownBytes} known file bytes · ${summary.emptyFiles} empty files · ${summary.unknownSizes} unknown file sizes")
                            }
                            if (visibleRows.isEmpty()) Text(
                                if (rows.isNotEmpty()) "No items match these filters."
                                else if (currentSpace == null) "No spaces available." else "This folder is empty."
                            )
                        }
                        if (query.isNotEmpty() || type != FolderType.All || sort != FolderSort.Name || favoritesOnly)
                            TextButton(enabled = filtersEnabled, onClick = { if (filtersEnabled) resetLocalFilters() }) { Text("Clear filters") }
                    }
                    Text("File categories use extensions. Size filters use known direct file sizes. Search and favorites stay in this session.", style = MaterialTheme.typography.bodySmall)
                }
                if (currentSpace != null) {
                    item {
                        OutlinedTextField(value = nestedQuery, onValueChange = {
                            if (it.length <= 256) { nestedQuery = it; nestedReport = null }
                        }, enabled = filtersEnabled, singleLine = true, modifier = Modifier.fillMaxWidth(),
                            label = { Text("Search nested folders") })
                        OutlinedButton(enabled = filtersEnabled && nestedQuery.isNotBlank(), onClick = { searchNested() }) {
                            Text("Search this subtree")
                        }
                        searchCancel?.let { flag ->
                            TextButton(onClick = { flag.set(true); status = "Cancelling search…" }) { Text("Cancel search") }
                        }
                        Text("Names only. The search stays in this session; results may change.", style = MaterialTheme.typography.bodySmall)
                    }
                    nestedReport?.let { report ->
                        item {
                            Text(if (report.limited) "Partial nested results" else "Nested results",
                                style = MaterialTheme.typography.titleMedium)
                            Text("${report.results.size} matches · ${report.folders} folders · ${report.inspected} items")
                        }
                        items(report.results, key = { "nested:" + it.record.id }) { match ->
                            val target = stack + match.path.map { FolderStep(it.id, it.name) }
                            val safe = target.size <= 64 && target.map { it.id }.distinct().size == target.size &&
                                target.lastOrNull()?.id == match.parentId
                            OutlinedButton(enabled = navigationEnabled && safe, modifier = Modifier.fillMaxWidth(),
                                onClick = { load(currentSpace, target) }) {
                                Column(Modifier.fillMaxWidth()) {
                                    Text(match.record.name)
                                    Text("Open containing folder: " + target.joinToString(" / ") { it.name },
                                        style = MaterialTheme.typography.bodySmall)
                                }
                            }
                        }
                    }
                }
                items(visibleRows, key = { it.id }) { row ->
                    if (row.folder) {
                        OutlinedButton(enabled = navigationEnabled, modifier = Modifier.fillMaxWidth(), onClick = {
                            val selected = row.space
                            if (selected != null) load(selected, listOf(FolderStep(selected.root, selected.name)))
                            else load(currentSpace, stack + FolderStep(row.id, row.name))
                        }) { Column(Modifier.fillMaxWidth()) { Text(row.name); Text(row.description, style = MaterialTheme.typography.bodySmall) } }
                    } else if (row.downloadable) {
                        OutlinedButton(enabled = navigationEnabled, modifier = Modifier.fillMaxWidth(), onClick = {
                            clearDownload(); selectedFile = row; status = "Enter a separately trusted fingerprint."; error = false
                        }) {
                            Column(Modifier.fillMaxWidth()) {
                                Text(row.name); Text(row.description + " · Verify download", style = MaterialTheme.typography.bodySmall)
                            }
                        }
                    } else {
                        Column(Modifier.fillMaxWidth().padding(vertical = 8.dp)) {
                            Text(row.name, style = MaterialTheme.typography.bodyLarge)
                            Text(row.description, style = MaterialTheme.typography.bodySmall)
                            HorizontalDivider(Modifier.padding(top = 8.dp))
                        }
                    }
                    val colorSpace = currentSpace?.id
                    if (colorSpace != null && row.kind == "folder") {
                        val item = OrganizeItem(row.id,row.name,row.kind,row.size)
                        val color = folderColor(folderColors,colorSpace,item)
                        val colorGeneration = generation
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
                            color?.let { Box(Modifier.size(20.dp).background(Color(it.argb))) }
                            OrganizationMenu("Folder color: " + (color?.label ?: "Default"),
                                listOf("Default color") + FolderColor.entries.map { it.label }, filtersEnabled) { index ->
                                if (!busy && session != null && generation == colorGeneration &&
                                    currentSpace?.id == colorSpace && session?.uploadState() == null) {
                                    val changed = setFolderColor(folderColors,colorSpace,item,
                                        FolderColor.entries.getOrNull(index - 1))
                                    if (changed == null) { status = "Session folder color limit reached."; error = true }
                                    else folderColors = changed
                                }
                            }
                        }
                    }
                    val key = FavoriteKey(currentSpace?.id ?: "", row.id)
                    val starred = key in favorites
                    TextButton(enabled = filtersEnabled, onClick = {
                        val changed = toggleFavorite(favorites, key)
                        if (changed == null) { status = "Session favorite limit reached."; error = true }
                        else favorites = changed
                    }) { Text(if (starred) "★ Remove favorite" else "☆ Add favorite") }
                }
            }
            selectedFile?.let { selected ->
                item {
                    HorizontalDivider()
                    Text("Verified download", style = MaterialTheme.typography.headlineSmall)
                    Text(selected.name)
                    OutlinedTextField(
                        value = fingerprint,
                        onValueChange = { if (it.length <= 64) { fingerprint = it; verified = null; session?.clearContinuity(); resumeAvailable = false } },
                        enabled = !busy, singleLine = true, modifier = Modifier.fillMaxWidth(),
                        label = { Text("Trusted SHA-256 fingerprint") },
                        supportingText = { Text("From an independently trusted source. Maximum 16 MiB.") }
                    )
                    Button(enabled = !busy && fingerprint.matches(Regex("[a-fA-F0-9]{64}")),
                        modifier = Modifier.fillMaxWidth(), onClick = { verifySelected() }) { Text("Verify download") }
                    val canResume = currentSpace?.let { session?.canResume(it.id, selected.id) } == true
                    if (canResume) {
                        OutlinedButton(enabled = !busy && fingerprint.matches(Regex("[a-fA-F0-9]{64}")),
                            modifier = Modifier.fillMaxWidth(), onClick = { verifySelected(true) }) {
                            Text(if (resumeAvailable) "Retry / resume" else "Resume-capable transfer")
                        }
                        Text("Completed ranges stay in memory until navigation or disconnect. Restarting the app clears them.",
                            style = MaterialTheme.typography.bodySmall)
                    }
                    pauseFlag?.let { pause ->
                        TextButton(onClick = { pause.set(true); status = "Pausing after current network operation…" }) { Text("Pause") }
                    }
                    if (verified != null) {
                        if ((verified?.size ?: Int.MAX_VALUE) <= 65536) {
                            TextButton(enabled = !busy, onClick = {
                                try { preview = verified?.textPreview() }
                                catch (_: GraphFailure) { error = true; status = "Verified file cannot be previewed as plain UTF-8 text." }
                            }) { Text("Preview verified text") }
                            preview?.let { content ->
                                Text("Plain text preview", style = MaterialTheme.typography.titleSmall)
                                Text(content, style = MaterialTheme.typography.bodySmall)
                            }
                        }
                        Text("Choose a new file destination. Your document provider may store it remotely.")
                        OutlinedButton(enabled = !busy, modifier = Modifier.fillMaxWidth(), onClick = {
                            saving = true; busy = true
                            try { saveDocument.launch(safeDownloadName(selected.name)) }
                            catch (_: Exception) { saving = false; busy = false; error = true; status = "Document picker unavailable." }
                        }) { Text("Save verified file") }
                    }
                    TextButton(enabled = !busy, onClick = { clearDownload(); status = "Download cleared."; error = false }) { Text("Clear") }
                }
            }
            item {
                if (busy) LinearProgressIndicator(Modifier.fillMaxWidth())
                Text(status, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                    color = if (error) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onBackground)
            }
        }
    }
}

@Composable
private fun OrganizationMenu(label: String, options: List<String>, enabled: Boolean, select: (Int) -> Unit) {
    var expanded by remember { mutableStateOf(false) }
    Box {
        TextButton(enabled = enabled, onClick = { expanded = true }) { Text(label) }
        DropdownMenu(expanded = expanded && enabled, onDismissRequest = { expanded = false }) {
            options.forEachIndexed { index, item ->
                DropdownMenuItem(text = { Text(item) }, onClick = { expanded = false; select(index) })
            }
        }
    }
}
