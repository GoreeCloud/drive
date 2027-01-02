// SPDX-License-Identifier: Apache-2.0
package com.goreecloud.drive

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.addPathNodes
import androidx.compose.ui.graphics.vector.rememberVectorPainter
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.goreecloud.ui.material3.GoreeButtonVariant
import com.goreecloud.ui.material3.GoreeExpressiveBottomSheet
import com.goreecloud.ui.material3.GoreeExpressiveButton

// The look of a folder: a color and a sign. It is kept with the folder on the server, so everybody
// who can open the folder sees it. The same words, colors and signs as on the web (apps/web/src/looks.mjs).

internal data class FolderLook(val color: String = "", val sign: String = "") {
    /** "green home", "green" or "- home", as it is kept. Empty: no look. */
    fun write(): String = listOf(color.ifEmpty { if (sign.isEmpty()) "" else "-" }, sign).filter { it.isNotEmpty() }.joinToString(" ")
    companion object {
        val NONE = FolderLook()
        /** Anything that is not a look counts as none. */
        fun read(text: String?): FolderLook {
            val parts = text.orEmpty().split(' '); val color = parts[0]; val sign = parts.getOrElse(1) { "" }
            if (parts.size > 2 || color != "-" && color !in COLORS || sign.isNotEmpty() && sign !in SIGNS) return NONE
            return FolderLook(if (color == "-") "" else color, sign)
        }
    }
}
/** The first one is how a folder looks without a choice. */
internal val COLORS: Map<String, Long> = linkedMapOf("teal" to 0xFF00697A, "blue" to 0xFF2B62C9, "violet" to 0xFF6D4BC3, "pink" to 0xFFB3245B, "red" to 0xFFC3302B,
    "orange" to 0xFFB4532A, "gold" to 0xFF8F6400, "green" to 0xFF1D7A43, "slate" to 0xFF55666B)
internal const val PLAIN = "teal"
private fun ring(x: Double, y: Double, r: Double) = "M${x - r} ${y}a$r $r 0 1 0 ${2 * r} 0a$r $r 0 1 0 ${-2 * r} 0z"
private fun box(x: Double, y: Double, w: Double, h: Double, r: Double) = "M${x + r} ${y}h${w - 2 * r}a$r $r 0 0 1 $r ${r}v${h - 2 * r}a$r $r 0 0 1 ${-r} ${r}h${-(w - 2 * r)}a$r $r 0 0 1 ${-r} ${-r}v${-(h - 2 * r)}a$r $r 0 0 1 $r ${-r}z"
/** Name and lines of each sign. */
internal val SIGNS: Map<String, Pair<String, String>> = linkedMapOf(
    "home" to ("House" to "M4 11.5 12 4.5l8 7M6 10v9.5h12V10M10 19.5V14h4v5.5"),
    "heart" to ("Heart" to "M12 20S4 15 4 9.3A4.3 4.3 0 0 1 12 7a4.3 4.3 0 0 1 8 2.3C20 15 12 20 12 20z"),
    "school" to ("School" to "M2.5 9.5 12 5l9.5 4.5L12 14zM6.5 11.5V16c3 2.5 8 2.5 11 0v-4.5"),
    "plane" to ("Travel" to "M20.5 3.5 3.5 10.5l6.5 3 3 6.5zM10 13.5l4-4"),
    "car" to ("Car" to "M4 16v-4l2-5.5h12L20 12v4zM4 12h16M7 16v2.5M17 16v2.5"),
    "food" to ("Food" to "M7 3.5V20M4.5 3.5v5a2.5 2.5 0 0 0 5 0v-5M17 20v-7M17 13c-3 0-3-9 0-9.5z"),
    "leaf" to ("Leaf" to "M5 19c0-9 5-14 15-14 0 10-5 14-12 14M5 19c2-5 5-8 9-9.5"),
    "camera" to ("Camera" to "M3.5 8h4L9 5.5h6L16.5 8h4v11h-17z" + ring(12.0, 13.0, 3.4)),
    "music" to ("Music" to "M9 17.5V6l10-2v11.5" + ring(6.5, 17.5, 2.5) + ring(16.5, 15.5, 2.5)),
    "film" to ("Film" to box(3.5, 5.0, 17.0, 14.0, 2.0) + "M8 5v14M16 5v14M3.5 12h17"),
    "book" to ("Book" to "M12 6.5C10 5 7 4.5 4 5v13.5c3-.5 6 0 8 1.5 2-1.5 5-2 8-1.5V5c-3-.5-6 0-8 1.5zM12 6.5V20"),
    "work" to ("Work" to box(3.5, 8.0, 17.0, 11.5, 2.0) + "M9 8V5h6v3M3.5 13h17"),
    "money" to ("Money" to box(3.5, 6.0, 17.0, 13.0, 2.5) + "M20.5 10.5H16a2 2 0 0 0 0 4h4.5"),
    "health" to ("Health" to "M9.5 4h5v5.5H20v5h-5.5V20h-5v-5.5H4v-5h5.5z"),
    "gift" to ("Gift" to "M4 9.5h16V13H4zM5.5 13v7h13v-7M12 9.5V20M12 9.5C9 9.5 7 8 7.5 6S11 5 12 9.5c1-4.5 4-5.5 4.5-3.5S15 9.5 12 9.5z"),
    "paw" to ("Pets" to ring(6.0, 11.0, 1.8) + ring(10.0, 6.5, 1.8) + ring(14.5, 6.5, 1.8) + ring(18.5, 11.0, 1.8) + "M12.2 11.5c-3 0-5 4-4.6 6s2.6 1.5 4.6 1.5 4.3.5 4.7-1.5-1.7-6-4.7-6z"),
    "tool" to ("Tools" to "M14.5 6.5a4 4 0 0 1 5-2.5l-2.5 2.7.8 2.2 2.2.6L22 7a4.3 4.3 0 0 1-6 5L7.5 20.5l-4-4L12 8"),
    "flag" to ("Flag" to "M5.5 21V4M5.5 5c5-2.5 8 2.5 13.5 0v9c-5.5 2.5-8.5-2.5-13.5 0"),
    "star" to ("Star" to "m12 3 2.7 5.7 6.3.8-4.6 4.3 1.2 6.2L12 17l-5.6 3 1.2-6.2L3 9.5l6.3-.8z"),
    "lock" to ("Lock" to box(5.0, 10.5, 14.0, 10.0, 2.5) + "M8 10.5V8a4 4 0 0 1 8 0v2.5"),
    "code" to ("Code" to "m8 7-5 5 5 5M16 7l5 5-5 5M13.5 5l-3 14"),
    "box" to ("Box" to "M4 8l8-4 8 4v8.5l-8 4-8-4zM4 8l8 4 8-4M12 12v8.5"),
    "sun" to ("Sun" to ring(12.0, 12.0, 4.0) + "M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M18.4 5.6 17 7M7 17l-1.4 1.4"))

@Composable private fun dark() = MaterialTheme.colorScheme.surface.let { it.red + it.green + it.blue < 1.5f }
/** Filled shapes: lighter on a dark page, with dark lines on them. */
@Composable private fun tone(seed: Long): Color = if (dark()) lerp(Color(seed), Color.White, .48f) else Color(seed)
@Composable private fun ink(): Color = if (dark()) Color(0xFF1B1F20) else Color.White

private const val FOLDER = "M2.5 7A2.5 2.5 0 0 1 5 4.5h4.2c.7 0 1.3.3 1.8.8l1 1c.3.3.6.4 1 .4h6A2.5 2.5 0 0 1 21.5 9.2V17A2.5 2.5 0 0 1 19 19.5H5A2.5 2.5 0 0 1 2.5 17z"
private const val PAGE = "M6.5 2H14l5.5 5.5v12A2.5 2.5 0 0 1 17 22H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"
private const val CORNER = "M14 2l5.5 5.5H15.5A1.5 1.5 0 0 1 14 6z"
private fun ImageVector.Builder.lines(d: String, color: Color, width: Float) =
    addPath(addPathNodes(d), stroke = SolidColor(color), strokeLineWidth = width, strokeLineCap = StrokeCap.Round, strokeLineJoin = StrokeJoin.Round)
private fun signGlyph(name: String): ImageVector = ImageVector.Builder(name, 24.dp, 24.dp, 24f, 24f).lines(SIGNS.getValue(name).second, Color.Black, 1.9f).build()

/** What a kind of file looks like: its color, lines and filled parts. The same as on the web. */
private val PAGES: Map<FileType, Triple<Long, String, String>> = mapOf(
    FileType.Image to Triple(0xFFB4532A, "", "M6.8 18.5l3.2-4.3 2 2.3 1.7-2 3 4zM8 11.3a1.4 1.4 0 1 0 2.8 0 1.4 1.4 0 1 0-2.8 0z"),
    FileType.Video to Triple(0xFFB3245B, "", "M9.3 10.6c0-.6.6-.9 1.1-.6l4.6 2.9c.5.3.5.9 0 1.2l-4.6 2.9c-.5.3-1.1 0-1.1-.6z"),
    FileType.Audio to Triple(0xFF7A3FC4, "M10 16.8v-6l5-1v6", "M7.4 16.8a1.5 1.3 0 1 0 3 0 1.5 1.3 0 1 0-3 0zM12.4 15.8a1.5 1.3 0 1 0 3 0 1.5 1.3 0 1 0-3 0z"),
    FileType.Pdf to Triple(0xFFC3302B, "M7.5 17.5c2.5-1 4.3-3.9 4.3-7.2 0 3.3 1.8 5.3 4.5 5.6-3.2 0-6.3.5-8.8 1.6z", ""),
    FileType.Sheet to Triple(0xFF1D7A43, "M7.5 10.5h8.5v7.5H7.5zM7.5 14.2H16M11.7 10.5V18", ""),
    FileType.Slides to Triple(0xFF93660A, "M7.2 10.5h9v5.5h-9zM11.7 16v2.2M9.7 18.3h4", ""),
    FileType.Mark to Triple(0xFF5B4BB5, "M7 17.8v-6.6l3.3 3.8 3.3-3.8v6.6M16.3 11.2v6.6", ""),
    FileType.Document to Triple(0xFF2B62C9, "M7.5 11h8.5M7.5 14.2h8.5M7.5 17.4h5", ""),
    FileType.Archive to Triple(0xFF75604A, "M11.7 9v.01M11.7 11.5v.01M11.7 14v.01", "M10.2 15.7h3v2.8h-3z"),
    FileType.Code to Triple(0xFF4C5D73, "M9.7 11.2l-2.5 2.8 2.5 2.8M13.8 11.2l2.5 2.8-2.5 2.8", ""),
    FileType.File to Triple(0xFF5F6B70, "", ""))

@Composable internal fun FolderIcon(look: FolderLook, size: Dp, modifier: Modifier = Modifier) {
    val color = tone(COLORS[look.color] ?: COLORS.getValue(PLAIN)); val ink = ink()
    val vector = remember(look, color, ink) {
        ImageVector.Builder("folder", 24.dp, 24.dp, 24f, 24f).addPath(addPathNodes(FOLDER), fill = SolidColor(color)).apply {
            if (look.sign.isEmpty()) addPath(addPathNodes("M2.5 10h19v1.4h-19z"), fill = SolidColor(ink.copy(alpha = .28f)))
            else { addGroup(translationX = 7.1f, translationY = 9.3f, scaleX = .408f, scaleY = .408f); lines(SIGNS.getValue(look.sign).second, ink, 3f); clearGroup() }
        }.build()
    }
    Image(rememberVectorPainter(vector), null, modifier.size(size))
}
@Composable internal fun FileIcon(type: FileType, size: Dp, modifier: Modifier = Modifier) {
    if (type == FileType.Folder) return FolderIcon(FolderLook.NONE, size, modifier)
    val (seed, lines, solid) = PAGES.getValue(type); val color = tone(seed); val ink = ink()
    val vector = remember(type, color, ink) {
        ImageVector.Builder(type.name, 24.dp, 24.dp, 24f, 24f).addPath(addPathNodes(PAGE), fill = SolidColor(color)).addPath(addPathNodes(CORNER), fill = SolidColor(ink.copy(alpha = .4f))).apply {
            if (solid.isNotEmpty()) addPath(addPathNodes(solid), fill = SolidColor(ink))
            if (lines.isNotEmpty()) lines(lines, ink, 1.3f)
        }.build()
    }
    Image(rememberVectorPainter(vector), null, modifier.size(size))
}

@OptIn(ExperimentalLayoutApi::class)
@Composable internal fun LookSheet(item: Item, now: FolderLook, close: () -> Unit, save: (FolderLook) -> Unit) = GoreeExpressiveBottomSheet("Icon and color", "Close", close) {
    var color by rememberSaveable(item.id) { mutableStateOf(now.color.ifEmpty { PLAIN }) }
    var sign by rememberSaveable(item.id) { mutableStateOf(now.sign) }
    val chosen = FolderLook(if (color == PLAIN) "" else color, sign)
    val scheme = MaterialTheme.colorScheme
    Column(Modifier.verticalScroll(rememberScrollState())) {
        Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            FolderIcon(chosen, 76.dp); Spacer(Modifier.width(16.dp))
            Column {
                Text(item.name, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, maxLines = 2, overflow = TextOverflow.Ellipsis)
                Text("Others see this look too.", color = scheme.onSurfaceVariant)
            }
        }
        Text("Color", Modifier.padding(top = 16.dp, bottom = 10.dp).semantics { heading() }, fontWeight = FontWeight.SemiBold)
        FlowRow(Modifier.selectableGroup(), Arrangement.spacedBy(11.dp), Arrangement.spacedBy(11.dp)) {
            for ((name, seed) in COLORS) {
                val on = name == color
                Box(Modifier.size(48.dp).clip(CircleShape).selectable(on, role = Role.RadioButton) { color = name }.semantics { contentDescription = name.replaceFirstChar { it.uppercase() } }
                    .then(if (on) Modifier.border(3.dp, tone(seed), CircleShape) else Modifier), Alignment.Center) {
                    Box(Modifier.size(if (on) 36.dp else 44.dp).background(tone(seed), CircleShape), Alignment.Center) { if (on) Sign(Glyph.check, 20.dp, ink()) }
                }
            }
        }
        Text("Sign on the folder", Modifier.padding(top = 20.dp, bottom = 10.dp).semantics { heading() }, fontWeight = FontWeight.SemiBold)
        FlowRow(Modifier.selectableGroup(), Arrangement.spacedBy(8.dp), Arrangement.spacedBy(8.dp)) {
            for (name in listOf("") + SIGNS.keys) {
                val on = name == sign
                Box(Modifier.size(50.dp, 48.dp).clip(RoundedCornerShape(14.dp)).background(if (on) tone(COLORS.getValue(color)) else scheme.surfaceContainerHigh)
                    .selectable(on, role = Role.RadioButton) { sign = name }.semantics { contentDescription = SIGNS[name]?.first ?: "No sign" }, Alignment.Center) {
                    val tint = if (on) ink() else scheme.onSurface
                    if (name.isEmpty()) Sign(Glyph.close, 20.dp, tint) else Sign(remember(name) { signGlyph(name) }, 24.dp, tint)
                }
            }
        }
        Row(Modifier.fillMaxWidth().padding(top = 20.dp, bottom = 12.dp).navigationBarsPadding(), Arrangement.spacedBy(12.dp)) {
            GoreeExpressiveButton("Back to plain", { save(FolderLook.NONE) }, Modifier.weight(1f), GoreeButtonVariant.Tonal)
            GoreeExpressiveButton("Save", { save(chosen) }, Modifier.weight(1f))
        }
    }
}
