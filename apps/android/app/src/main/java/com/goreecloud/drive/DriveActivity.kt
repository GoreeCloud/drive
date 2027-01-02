// SPDX-License-Identifier: Apache-2.0
package com.goreecloud.drive

import android.app.Application
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import com.goreecloud.ui.material3.GoreeAccent
import com.goreecloud.ui.material3.GoreeCloudExpressiveTheme
import com.goreecloud.ui.material3.GoreeScreenshots

class DriveApplication : Application() {
    /** Drive shows private files, so screenshots start blocked. The person decides in the settings. */
    lateinit var screenshots: GoreeScreenshots private set
    internal val flow by lazy { Flow(this) }
    internal val player by lazy { Player(this, flow) }
    override fun onCreate() { super.onCreate(); screenshots = GoreeScreenshots.install(this) }
}
class DriveActivity : ComponentActivity() {
    private val model: DriveModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        // Only a new answer is used. After turning the phone the intent is still the old one.
        if (savedInstanceState == null) answer(intent)
        setContent {
            // The system's choice "remove animations" counts here too.
            val still = remember { Settings.Global.getFloat(contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f }
            GoreeCloudExpressiveTheme(accent = GoreeAccent.Lagoon, reduceMotion = still) {
                val pick = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { model.upload(it) }
                val save = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/octet-stream")) { model.saveTo(it) }
                val doors = remember {
                    Doors(::browse,
                        { text -> startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_SUBJECT, "GoreeCloud Drive").putExtra(Intent.EXTRA_TEXT, text), null)) },
                        { try { pick.launch(arrayOf("*/*")) } catch (_: ActivityNotFoundException) { model.message = "This phone has no app for choosing files." to true } },
                        { item -> try { model.saving = item; save.launch(item.name) } catch (_: ActivityNotFoundException) { model.message = "This phone has no app for saving files." to true } },
                        (application as DriveApplication).screenshots)
                }
                BackHandler(model.phase == Phase.SignedIn && (model.places.size > 1 || model.place.tab != Tab.Dashboard || model.found != null || model.chosen.isNotEmpty() || model.viewing.isNotEmpty())) { model.back() }
                val notices = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { }
                LaunchedEffect(model.wantNotices) { if (model.wantNotices) { model.wantNotices = false; model.choices.askedNotices = true; if (android.os.Build.VERSION.SDK_INT >= 33) notices.launch(android.Manifest.permission.POST_NOTIFICATIONS) } }
                LaunchedEffect(model.player.trouble) { model.player.trouble?.let { model.message = it to true; model.player.trouble = null } }
                LaunchedEffect(model.flow.net) { if (model.offline && model.flow.net != Net.None) model.reload() }
                LaunchedEffect(model.opened) {
                    model.opened?.let { intent ->
                        model.opened = null
                        try { startActivity(intent) } catch (_: ActivityNotFoundException) { model.message = "No app on this phone opens this kind of file. You can save it to the phone." to true }
                    }
                }
                DriveApp(model, doors)
            }
        }
    }
    override fun onNewIntent(intent: Intent) { super.onNewIntent(intent); answer(intent) }
    override fun onStart() { super.onStart(); model.resume() }
    private fun answer(intent: Intent?) {
        if (intent?.action == Flow.SHOW) { intent.action = Intent.ACTION_MAIN; if (model.phase == Phase.SignedIn) model.also(Tab.Syncing); return }
        val data = intent?.dataString ?: return
        if (intent.action != Intent.ACTION_VIEW || !data.startsWith(REDIRECT)) return
        intent.data = null
        model.finishSignIn(data)
    }
    // The person's own browser: Drive never sees the password, and a session there can be used.
    private fun browse(address: String): Boolean = try {
        startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(address)).addCategory(Intent.CATEGORY_BROWSABLE)); true
    } catch (_: ActivityNotFoundException) { false }
}
