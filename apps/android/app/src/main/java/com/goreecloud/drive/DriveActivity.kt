// SPDX-License-Identifier: Apache-2.0
package com.goreecloud.drive

import android.os.Bundle
import android.net.Uri
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import com.goreecloud.ui.material3.GoreeCloudExpressiveTheme
import com.goreecloud.ui.material3.GoreeAccent
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class DriveActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            GoreeCloudExpressiveTheme(accent = GoreeAccent.Lagoon) {
                var files by remember { mutableStateOf(false) }
                if (files) GraphScreen(onIntegrity = { files = false })
                else DriveIntegrityScreen(onFiles = { files = true })
            }
        }
    }
}

@Composable
private fun DriveIntegrityScreen(onFiles: () -> Unit) {
    val resolver = LocalContext.current.contentResolver
    val scope = rememberCoroutineScope()
    var uri by remember { mutableStateOf<Uri?>(null) }
    var expected by remember { mutableStateOf("") }
    var result by remember { mutableStateOf<IntegrityResult?>(null) }
    var busy by remember { mutableStateOf(false) }
    var status by remember { mutableStateOf("Choose a file to begin.") }
    val choose = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { selected ->
        if (selected != null && !busy) {
            uri = selected
            result = null
            status = "File selected."
        }
    }
    Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
        Column(
            modifier = Modifier.safeDrawingPadding().verticalScroll(rememberScrollState()).padding(24.dp),
            verticalArrangement = Arrangement.spacedBy(20.dp)
        ) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                Text("GoreeCloud Drive", style = MaterialTheme.typography.titleLarge)
                TextButton(enabled = !busy, onClick = onFiles) { Text("Files") }
            }
            Text("Drive Integrity", style = MaterialTheme.typography.labelLarge)
            Text("Know your files are intact.", style = MaterialTheme.typography.headlineLarge)
            Text("Calculate or compare a SHA-256 fingerprint. This app does not upload your file. A chosen document provider may retrieve it from its own storage.")
            OutlinedButton(onClick = { choose.launch(arrayOf("*/*")) }, enabled = !busy, modifier = Modifier.fillMaxWidth()) {
                Text(if (uri == null) "Choose file" else "Choose another file")
            }
            OutlinedTextField(
                value = expected,
                onValueChange = { if (it.length <= 64) { expected = it; result = null; status = "Ready to check." } },
                label = { Text("Expected SHA-256 (optional)") },
                singleLine = true,
                enabled = !busy,
                modifier = Modifier.fillMaxWidth(),
                supportingText = { Text("64 hexadecimal characters, or leave blank.") }
            )
            Button(enabled = uri != null && !busy, modifier = Modifier.fillMaxWidth(), onClick = {
                val selected = uri ?: return@Button
                val wanted = expected
                result = null
                busy = true
                status = "Checking file…"
                scope.launch {
                    try {
                        validateExpected(wanted)
                        val verified = withContext(Dispatchers.IO) {
                            val ioScope = this
                            resolver.openInputStream(selected)?.use { stream ->
                                checkIntegrity(stream, wanted, checkActive = { ioScope.ensureActive() })
                            } ?: error("Unable to open the selected file.")
                        }
                        result = verified
                        status = when (verified.matches) {
                            true -> "Verified — fingerprint matches."
                            false -> "Mismatch — fingerprint does not match."
                            null -> "Fingerprint calculated."
                        }
                    } catch (cancelled: CancellationException) {
                        throw cancelled
                    } catch (_: Exception) {
                        status = "Unable to verify. Check the file, expected hash and 1 GiB limit."
                    } finally {
                        busy = false
                    }
                }
            }) { Text("Check integrity") }
            TextButton(enabled = !busy, onClick = {
                uri = null; expected = ""; result = null; status = "Choose a file to begin."
            }) { Text("Clear") }
            if (busy) LinearProgressIndicator(Modifier.fillMaxWidth())
            Text(status, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                color = if (result?.matches == false) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onBackground)
            result?.let { value ->
                Text("Fingerprint", style = MaterialTheme.typography.titleMedium)
                SelectionContainer { Text(value.digest) }
                Text("${value.bytes} bytes")
            }
            HorizontalDivider()
            Text("Local integrity · 1 GiB limit. File browsing is separately available for test sessions; production account access and sync remain unqualified.",
                style = MaterialTheme.typography.bodySmall)
        }
    }
}
