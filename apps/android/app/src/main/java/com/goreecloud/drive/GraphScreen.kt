// SPDX-License-Identifier: Apache-2.0
package com.goreecloud.drive

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private data class FolderStep(val id: String, val name: String)
private data class ExplorerRow(val id: String, val name: String, val description: String, val folder: Boolean, val space: GraphSpace? = null)

@Composable
internal fun GraphScreen(onIntegrity: () -> Unit) {
    val scope = rememberCoroutineScope()
    var origin by remember { mutableStateOf("") }
    var token by remember { mutableStateOf("") }
    var session by remember { mutableStateOf<GraphSession?>(null) }
    var request by remember { mutableStateOf<Job?>(null) }
    var currentSpace by remember { mutableStateOf<GraphSpace?>(null) }
    var stack by remember { mutableStateOf<List<FolderStep>>(emptyList()) }
    var rows by remember { mutableStateOf<List<ExplorerRow>>(emptyList()) }
    var title by remember { mutableStateOf("Spaces") }
    var status by remember { mutableStateOf("Not connected.") }
    var error by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var generation by remember { mutableStateOf(0L) }
    fun disconnect(message: String = "Disconnected.", failed: Boolean = false) {
        generation++
        session?.close(); session = null
        request?.cancel(); request = null
        token = ""; origin = ""; rows = emptyList(); stack = emptyList(); currentSpace = null
        title = "Spaces"; busy = false; status = message; error = failed
    }
    // Closing the session on navigation or Activity destruction invalidates any delayed response.
    DisposableEffect(session) {
        val active = session
        onDispose { active?.close() }
    }
    fun load(nextSpace: GraphSpace?, nextStack: List<FolderStep>) {
        val active = session ?: return
        if (busy) return
        val operation = ++generation
        busy = true; error = false; rows = emptyList(); status = "Loading…"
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
                            it.kind == GraphKind.Folder && nextStack.size < 64 && nextStack.none { step -> step.id == it.id })
                    }
                }
                if (operation == generation && session === active) {
                    rows = loaded; status = if (loaded.isEmpty()) "No entries." else "${loaded.size} entries"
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

    Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
        LazyColumn(
            modifier = Modifier.safeDrawingPadding().fillMaxSize(),
            contentPadding = PaddingValues(24.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp)
        ) {
            item {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text("GoreeCloud Drive", style = MaterialTheme.typography.titleLarge)
                    TextButton(onClick = { disconnect(); onIntegrity() }) { Text("Integrity") }
                }
                Text("Files", style = MaterialTheme.typography.headlineLarge)
                Text("Read-only development explorer. Connect only to a dedicated test server using a short-lived development token. Production sign-in is not qualified.")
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
                item {
                    Button(enabled = origin.isNotBlank() && token.isNotEmpty(), modifier = Modifier.fillMaxWidth(), onClick = {
                        try {
                            session = GraphSession(origin, token)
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
                        TextButton(enabled = !busy, onClick = { load(null, emptyList()) }) { Text("Spaces") }
                        TextButton(enabled = !busy && stack.size > 1, onClick = { load(currentSpace, stack.dropLast(1)) }) { Text("Back") }
                        TextButton(onClick = { disconnect() }) { Text("Disconnect") }
                    }
                    Text(title, style = MaterialTheme.typography.headlineSmall)
                }
                items(rows, key = { it.id }) { row ->
                    if (row.folder) {
                        OutlinedButton(enabled = !busy, modifier = Modifier.fillMaxWidth(), onClick = {
                            val selected = row.space
                            if (selected != null) load(selected, listOf(FolderStep(selected.root, selected.name)))
                            else load(currentSpace, stack + FolderStep(row.id, row.name))
                        }) { Column(Modifier.fillMaxWidth()) { Text(row.name); Text(row.description, style = MaterialTheme.typography.bodySmall) } }
                    } else {
                        Column(Modifier.fillMaxWidth().padding(vertical = 8.dp)) {
                            Text(row.name, style = MaterialTheme.typography.bodyLarge)
                            Text(row.description, style = MaterialTheme.typography.bodySmall)
                            HorizontalDivider(Modifier.padding(top = 8.dp))
                        }
                    }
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
