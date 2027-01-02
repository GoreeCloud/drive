// SPDX-License-Identifier: Apache-2.0
package com.goreecloud.drive

import android.app.Activity
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Shader
import android.os.Bundle
import com.goreecloud.ui.material3.GoreeScreenshotMode
import java.io.ByteArrayOutputStream

/**
 * Only in debug builds: shows the screens with made-up data and without a server.
 * adb shell am start -n com.goreecloud.drive/.FixtureActivity --ez signed-in true --ez screenshots true
 */
class FixtureActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val server = sample().apply { delay = intent.getIntExtra("delay", 0).toLong(); slow = intent.getIntExtra("slow", 0).toLong() }
        // Real photos and videos that were put there for a test: adb shell run-as PACKAGE cp FILE files/made/
        java.io.File(filesDir, "made").listFiles()?.sortedBy { it.name }?.forEach { f -> server.add(f.name, server.nodes.values.first { it.name == "2026" }.id, data = f.readBytes(), modified = System.currentTimeMillis() - 1000) }
        // Only for this app; the phone keeps its own setting.
        if (android.os.Build.VERSION.SDK_INT >= 31) getSystemService(android.app.UiModeManager::class.java).setApplicationNightMode(
            if (intent.getBooleanExtra("night", false)) android.app.UiModeManager.MODE_NIGHT_YES else android.app.UiModeManager.MODE_NIGHT_AUTO)
        Flow.fixed = if (intent.getBooleanExtra("offline", false)) Net.None else Net.Free
        if (intent.getBooleanExtra("offline", false)) server.fault = { throw java.io.IOException("offline") }
        val inside = intent.getBooleanExtra("signed-in", true)
        val vault = object : Vault {
            var held = if (inside) Account(server.origin.toString(), "${server.provider}/o/drive/", "person-1", "Alex Example", "", server.refresh, 0, 0) else null
            override fun account() = held
            override fun keep(account: Account?) { held = account }
            override fun pending(): PendingSignIn? = null
            override fun keep(pending: PendingSignIn?) = Unit
        }
        DriveModel.parts = { c -> Parts(server, vault, Choices(c).apply {
            this.server = "drive.fixture.test"; askedNotices = true; if (!intent.getBooleanExtra("keep", false)) { guide = if (intent.getBooleanExtra("welcome", false)) 1 else GUIDE_STEPS + 1; tips = if (intent.getBooleanExtra("tips", false)) emptySet() else Tip.entries.toSet() } }) }
        (application as DriveApplication).screenshots.choose(if (intent.getBooleanExtra("screenshots", true)) GoreeScreenshotMode.Always else GoreeScreenshotMode.Block)
        startActivity(Intent(this, DriveActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK))
        finish()
    }
    private fun photo(a: Int, b: Int): ByteArray {
        val bitmap = Bitmap.createBitmap(160, 160, Bitmap.Config.ARGB_8888)
        Canvas(bitmap).apply {
            drawRect(0f, 0f, 160f, 160f, Paint().apply { shader = LinearGradient(0f, 0f, 0f, 160f, a, b, Shader.TileMode.CLAMP) })
            drawCircle(112f, 46f, 18f, Paint().apply { color = Color.WHITE; alpha = 210 })
            drawPath(android.graphics.Path().apply { moveTo(0f, 160f); lineTo(58f, 76f); lineTo(96f, 126f); lineTo(118f, 100f); lineTo(160f, 160f); close() }, Paint().apply { color = 0xFF24434A.toInt(); isAntiAlias = true })
        }
        return ByteArrayOutputStream().also { bitmap.compress(Bitmap.CompressFormat.JPEG, 85, it) }.toByteArray()
    }
    private fun sample() = FixtureDrive().apply {
        val now = System.currentTimeMillis(); val day = 86_400_000L
        val photos = add("Photos", folder = true, modified = now - 2 * day)
        val house = add("House", folder = true, modified = now - 9 * day).apply { starred = true }
        val school = add("School", folder = true, modified = now - 30 * day)
        add("Music", folder = true, modified = now - 20 * day); add("Recipes", folder = true, modified = now - 15 * day).let { kept["${it.id} look"] = "coral cooking" }; kept["${house.id} look"] = "green home"; kept["${school.id} look"] = "blue school"; kept["${photos.id} look"] = "orange camera"
        kept["$space pins"] = listOf(house, photos, school).joinToString(" ") { it.id }
        add("Shopping list.gmd", data = "<!-- goreemark:0.1 -->\n# Shopping\n".toByteArray(), modified = now - 2 * 3_600_000)
        val year = add("2026", photos.id, true, modified = now - 2 * day)
        add("Insurance", house.id, true, modified = now - 40 * day)
        val looks = listOf(0xFFF5B971.toInt() to 0xFFB3554D.toInt(), 0xFF8EC5DE.toInt() to 0xFF3C7A8C.toInt(), 0xFFC9A6E4.toInt() to 0xFF5A4A9C.toInt())
        looks.forEachIndexed { i, (a, b) -> add("Lake ${i + 1}.jpg", year.id, data = photo(a, b), modified = now - i * day) }
        add("Garden in spring.jpg", data = photo(0xFFBFE3A3.toInt(), 0xFF3F8A5B.toInt()), modified = now - 3_600_000)
        add("Budget 2027.xlsx", data = ByteArray(48_213), modified = now - 5 * 3_600_000).starred = true
        add("Grandma's recipes.pdf", data = ByteArray(2_400_000), modified = now - 3 * day)
        add("Notes for the meeting with the school about the summer trip.txt", data = "Bring the form.\n".toByteArray(), modified = now - 4 * day)
        add("First steps.mp4", year.id, data = ByteArray(18_000_000), modified = now - 2 * day)
        // Real sound, so that the player can be tried: a few soft notes.
        fun tune(seconds: Int, notes: List<Double>): ByteArray { val rate = 8000; val n = seconds * rate; val b = java.nio.ByteBuffer.allocate(44 + n * 2).order(java.nio.ByteOrder.LITTLE_ENDIAN)
            b.put("RIFF".toByteArray()).putInt(36 + n * 2).put("WAVEfmt ".toByteArray()).putInt(16).putShort(1).putShort(1).putInt(rate).putInt(rate * 2).putShort(2).putShort(16).put("data".toByteArray()).putInt(n * 2)
            for (i in 0 until n) { val t = i.toDouble() / rate; val beat = t % .5; b.putShort((kotlin.math.sin(2 * Math.PI * notes[(t * 2).toInt() % notes.size] * t) * 5000 * kotlin.math.exp(-4 * beat)).toInt().toShort()) }; return b.array() }
        val songs = nodes.values.first { it.name == "Music" }
        add("Morning light.wav", songs.id, data = tune(75, listOf(262.0, 330.0, 392.0, 523.0, 392.0, 330.0)), modified = now - 20 * day)
        add("River road.wav", songs.id, data = tune(40, listOf(220.0, 277.0, 330.0, 440.0)), modified = now - 21 * day)
        add("Grandpa tells a story.wav", songs.id, data = tune(20, listOf(196.0, 247.0)), modified = now - 22 * day)
        add("Birthday song.m4a", data = ByteArray(1_200_000), modified = now - 80 * day)
        val kitchen = add("Kitchen renovation", house.id, true, modified = now - day); val plan = add("Floor plan.pdf", kitchen.id, data = ByteArray(4_200_000), modified = now - 2 * 3_600_000)
        add("Oak and sage.jpg", kitchen.id, data = photo(0xFFE7D9BC.toInt(), 0xFF7E8F6B.toInt()), modified = now - 6 * day); versions[plan.id] = mutableListOf(now - day to 4_100_000, now - 4 * day to 3_900_000, now - 11 * day to 3_900_000)
        share(house, "robin", "Robin Lane", true, now - 23 * day); share(plan, "sam", "Sam Patel", false, now - 4 * day)
        add("Rental contract.pdf", house.id, data = ByteArray(310_000), modified = now - 50 * day)
        val trip = add("Our holiday", other, true, modified = now - day)
        add("Packing list.txt", trip.id, data = "Tent\n".toByteArray(), modified = now - day)
        add("Family tree.pdf", other, data = ByteArray(900_000), modified = now - 12 * day)
        trash += FixtureDrive.Gone("k1", FixtureDrive.Node("$space!old", "Old notes.txt", space, false, ByteArray(900)), "Old notes.txt", now - day)
        trash += FixtureDrive.Gone("k2", FixtureDrive.Node("$space!old2", "Drafts", house.id, true), "House/Drafts", now - 6 * day)
    }
}
