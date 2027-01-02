// SPDX-License-Identifier: Apache-2.0
package com.goreecloud.drive

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.addPathNodes
import androidx.compose.ui.graphics.vector.rememberVectorPainter
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.goreecloud.ui.material3.GoreeButtonVariant
import com.goreecloud.ui.material3.GoreeExpressiveBottomSheet
import com.goreecloud.ui.material3.GoreeExpressiveButton

// The look of a folder: a color and a sign. It is kept with the folder on the server, so everybody
// who can open the folder sees it. The same words, colors and signs as on the web: apps/web/src/looks.mjs
// and third_party/phosphor. A word never changes its meaning, and none is taken away.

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
internal val COLORS: Map<String, Long> = linkedMapOf("teal" to 0xFF00818F, "cyan" to 0xFF0B89B4, "sky" to 0xFF2F83D3, "blue" to 0xFF2B5FD0, "indigo" to 0xFF4A4FC6, "violet" to 0xFF6D48CC,
    "purple" to 0xFF8F3EC2, "magenta" to 0xFFB2349E, "pink" to 0xFFCF3678, "rose" to 0xFFD33F5C, "red" to 0xFFC7342B, "coral" to 0xFFD1552D, "orange" to 0xFFC46010, "amber" to 0xFFAD7406,
    "gold" to 0xFF8F7A0A, "lime" to 0xFF64840F, "green" to 0xFF2E8A3B, "emerald" to 0xFF0E8060, "brown" to 0xFF7E5438, "slate" to 0xFF54687A)
internal const val PLAIN = "teal"
/** Folders with a usual name get a sign by themselves, until somebody chooses one. */
private val USUAL = mapOf("documents" to "file", "pictures" to "image", "photos" to "image", "music" to "music", "videos" to "film", "scans" to "scan", "archive" to "archive")
internal fun usualSign(name: String): String = USUAL[name.trim().lowercase(java.util.Locale.ROOT)].orEmpty()
/** The signs that fit what somebody types, in their groups. Every typed word counts. */
internal fun findSigns(text: String): List<Pair<String, List<SignArt>>> {
    val wanted = text.lowercase(java.util.Locale.ROOT).split(' ').filter { it.isNotBlank() }; if (wanted.isEmpty()) return SIGN_GROUPS
    return SIGN_GROUPS.mapNotNull { (group, signs) ->
        val there = signs.filter { s -> val words = "$group ${s.label} ${s.words}".lowercase(java.util.Locale.ROOT).split(' ', '-'); wanted.all { w -> words.any { it.startsWith(w) } } }
        if (there.isEmpty()) null else group to there
    }
}

@Composable internal fun dark() = MaterialTheme.colorScheme.surface.let { it.red + it.green + it.blue < 1.5f }
/** A little lighter on a dark page. What is drawn on it is white everywhere. */
@Composable private fun tone(seed: Long): Color = if (dark()) lerp(Color(seed), Color.White, .14f) else Color(seed)

private const val FOLDER_BACK = "M3 11a7 7 0 0 1 7-7h13.2a7 7 0 0 1 4.9 2l2.3 2.2a4 4 0 0 0 2.8 1.1H54a7 7 0 0 1 7 7V40H3z"
private const val FOLDER_PAPER = "M14 10.5h36a3 3 0 0 1 3 3v19H11v-19a3 3 0 0 1 3-3z"
private const val FOLDER_FRONT = "M3 22a5.5 5.5 0 0 1 5.5-5.5h47A5.5 5.5 0 0 1 61 22v21a7 7 0 0 1-7 7H10a7 7 0 0 1-7-7z"
private const val FOLDER_EDGE = "M4 21.800a4.700 4.700 0 0 1 4.700-4.500h46.600a4.700 4.700 0 0 1 4.700 4.500"
private const val PAGE = "M5 9a6 6 0 0 1 6-6h21l17 17v35a6 6 0 0 1-6 6H11a6 6 0 0 1-6-6z"
private const val CORNER = "M32 3l17 17H36a4 4 0 0 1-4-4z"
private fun ImageVector.Builder.lines(d: String, color: Color, width: Float) =
    addPath(addPathNodes(d), stroke = SolidColor(color), strokeLineWidth = width, strokeLineCap = StrokeCap.Round, strokeLineJoin = StrokeJoin.Round)
private fun ImageVector.Builder.shape(path: String, color: Color, x: Float, y: Float, size: Float) {
    addGroup(translationX = x, translationY = y, scaleX = size / 256, scaleY = size / 256); addPath(addPathNodes(path), fill = SolidColor(color)); clearGroup()
}
private fun signGlyph(sign: SignArt): ImageVector = ImageVector.Builder(sign.id, 24.dp, 24.dp, 256f, 256f).addPath(addPathNodes(sign.path), fill = SolidColor(Color.Black)).build()

/** What a kind of file looks like: its color and its shape. The same as on the web. */
private val PAGES: Map<FileType, Pair<Long, String>> = mapOf(
    FileType.Image to (0xFFC46010 to KindArt.IMAGE), FileType.Video to (0xFF8F3EC2 to KindArt.VIDEO), FileType.Audio to (0xFFCF3678 to KindArt.AUDIO),
    FileType.Pdf to (0xFFC7342B to ""), FileType.Sheet to (0xFF1D7A43 to KindArt.SHEET), FileType.Slides to (0xFFAD7406 to KindArt.SLIDES), FileType.Mark to (0xFF5B4BB5 to ""),
    FileType.Document to (0xFF2B5FD0 to KindArt.DOCUMENT), FileType.Archive to (0xFF7E5438 to KindArt.ARCHIVE), FileType.Code to (0xFF54687A to KindArt.CODE), FileType.File to (0xFF5F6B70 to ""))

/** name: for folders whose sign comes from their usual name. */
@Composable internal fun FolderIcon(look: FolderLook, size: Dp, modifier: Modifier = Modifier, name: String = "") {
    val color = tone(COLORS[look.color] ?: COLORS.getValue(PLAIN)); val sign = look.sign.ifEmpty { usualSign(name) }
    val vector = remember(color, sign) {
        ImageVector.Builder("folder", 64.dp, 54.dp, 64f, 54f).apply {
            addPath(addPathNodes(FOLDER_BACK), fill = SolidColor(lerp(color, Color.Black, .24f)))
            addPath(addPathNodes(FOLDER_PAPER), fill = SolidColor(Color.White)); lines("M17 15h20", Color(0xFFB9C9CC), 2f)
            addPath(addPathNodes(FOLDER_FRONT), fill = Brush.verticalGradient(listOf(lerp(color, Color.White, .17f), lerp(color, Color.Black, .04f)), 16.5f, 50f))
            lines(FOLDER_EDGE, Color.White.copy(alpha = .38f), 1.2f)
            SIGNS[sign]?.let { shape(it.path, Color.White, 20.5f, 21f, 23f) }
        }.build()
    }
    Image(rememberVectorPainter(vector), null, modifier.size(size))
}
@Composable internal fun FileIcon(type: FileType, size: Dp, modifier: Modifier = Modifier) {
    if (type == FileType.Folder) return FolderIcon(FolderLook.NONE, size, modifier)
    val (seed, art) = PAGES.getValue(type); val color = tone(seed)
    val vector = remember(type, color) {
        ImageVector.Builder(type.name, 54.dp, 64.dp, 54f, 64f).apply {
            addPath(addPathNodes(PAGE), fill = SolidColor(color)); addPath(addPathNodes(CORNER), fill = SolidColor(lerp(color, Color.White, .55f)))
            when {
                type == FileType.Pdf -> lines("M14 43V32h3.5a3.100 3.100 0 0 1 0 6.200H14M24 32v11h2.300a5.500 5.500 0 0 0 0-11zM36.500 43V32h5M36.500 37.500h4.300", Color.White, 2.4f)
                type == FileType.Mark -> lines("M15.500 45V29.500l8.300 9 8.300-9V45M39 29.500V45", Color.White, 3.2f)
                art.isNotEmpty() -> shape(art, Color.White, 15.5f, 26f, 23f)
            }
        }.build()
    }
    Image(rememberVectorPainter(vector), null, modifier.size(size))
}

@Composable internal fun LookSheet(item: Item, now: FolderLook, close: () -> Unit, save: (FolderLook) -> Unit) = GoreeExpressiveBottomSheet("Color and icon", "Close", close) {
    var color by rememberSaveable(item.id) { mutableStateOf(now.color.ifEmpty { PLAIN }) }
    var sign by rememberSaveable(item.id) { mutableStateOf(now.sign) }
    var text by rememberSaveable(item.id) { mutableStateOf("") }
    var group by rememberSaveable(item.id) { mutableStateOf("") }
    val chosen = FolderLook(if (color == PLAIN) "" else color, sign)
    val scheme = MaterialTheme.colorScheme; val focus = LocalFocusManager.current
    val there = remember(text, group) { findSigns(text).filter { group.isEmpty() || it.first == group || text.isNotBlank() } }
    Column {
        LazyVerticalGrid(GridCells.Adaptive(50.dp), Modifier.weight(1f, false).testTag("look"), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            val whole: androidx.compose.foundation.lazy.grid.LazyGridItemSpanScope.() -> GridItemSpan = { GridItemSpan(maxLineSpan) }
            item("head", whole) {
                Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                    FolderIcon(chosen, 88.dp, name = item.name); Spacer(Modifier.width(16.dp))
                    Column {
                        Text(item.name, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, maxLines = 2, overflow = TextOverflow.Ellipsis)
                        Text("Others see this look too.", color = scheme.onSurfaceVariant)
                    }
                }
            }
            item("colors", whole) {
                @OptIn(ExperimentalLayoutApi::class)
                FlowRow(Modifier.fillMaxWidth().padding(vertical = 4.dp).selectableGroup(), Arrangement.SpaceBetween, maxItemsInEachRow = 7) {
                    for ((name, seed) in COLORS) {
                        val on = name == color
                        Box(Modifier.size(48.dp).clip(CircleShape).selectable(on, role = Role.RadioButton) { color = name }.semantics { contentDescription = name.replaceFirstChar { it.uppercase() } }, Alignment.Center) {
                            Box(Modifier.size(44.dp).then(if (on) Modifier.border(3.dp, scheme.primary, CircleShape) else Modifier), Alignment.Center) {
                                Box(Modifier.size(34.dp).background(tone(seed), CircleShape), Alignment.Center) { if (on) Sign(Glyph.check, 18.dp, Color.White) }
                            }
                        }
                    }
                    // The last line begins at the left as well.
                    repeat((7 - COLORS.size % 7) % 7) { Spacer(Modifier.size(48.dp)) }
                }
            }
            item("find", whole) {
                val clear = Color.Transparent; val pill = RoundedCornerShape(26.dp)
                TextField(text, { text = it.take(40) }, Modifier.fillMaxWidth().clip(pill).testTag("find-sign"), singleLine = true, shape = pill, placeholder = { Text("Find an icon") }, leadingIcon = { Sign(Glyph.search, 21.dp) },
                    colors = TextFieldDefaults.colors(focusedContainerColor = quietFill(), unfocusedContainerColor = quietFill(), focusedIndicatorColor = clear, unfocusedIndicatorColor = clear),
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done), keyboardActions = KeyboardActions(onDone = { focus.clearFocus() }))
            }
            if (text.isBlank()) item("groups", whole) {
                Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).selectableGroup(), Arrangement.spacedBy(8.dp)) {
                    for (name in listOf("") + SIGN_GROUPS.map { it.first }) Chip(name.ifEmpty { "All" }, group == name) { group = name }
                }
            }
            if (there.isEmpty()) item("none", whole) { Text("No icon fits these words.", Modifier.padding(vertical = 16.dp), color = scheme.onSurfaceVariant) }
            for ((name, signs) in there) {
                item("g $name", whole) { Text(name, Modifier.padding(top = 8.dp).semantics { heading() }, color = scheme.onSurfaceVariant, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold) }
                items(signs, { "s " + it.id }) { s ->
                    val on = s.id == sign
                    Box(Modifier.height(48.dp).clip(RoundedCornerShape(15.dp)).background(if (on) scheme.primary else quietFill())
                        .selectable(on, role = Role.RadioButton) { sign = if (on) "" else s.id }.semantics { contentDescription = s.label }, Alignment.Center) {
                        Sign(remember(s) { signGlyph(s) }, 25.dp, if (on) scheme.onPrimary else scheme.onSurface)
                    }
                }
            }
        }
        Row(Modifier.fillMaxWidth().padding(top = 14.dp, bottom = 12.dp).navigationBarsPadding(), Arrangement.spacedBy(12.dp)) {
            GoreeExpressiveButton("Back to plain", { save(FolderLook.NONE) }, Modifier.weight(1f), GoreeButtonVariant.Tonal)
            GoreeExpressiveButton("Save", { save(chosen) }, Modifier.weight(1f))
        }
    }
}
@Composable internal fun Chip(text: String, on: Boolean, choose: () -> Unit) = MaterialTheme.colorScheme.let { scheme ->
    Box(Modifier.heightIn(min = 44.dp).clip(RoundedCornerShape(22.dp)).background(if (on) scheme.primaryContainer else quietFill()).selectable(on, role = Role.Tab, onClick = choose).padding(horizontal = 15.dp, vertical = 8.dp), Alignment.Center) {
        Text(text, color = if (on) scheme.onPrimaryContainer else scheme.onSurface, fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.bodyMedium, maxLines = 1)
    }
}
