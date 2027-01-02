// SPDX-License-Identifier: Apache-2.0
package com.goreecloud.drive

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.graphics.vector.addPathNodes
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.goreecloud.ui.material3.GoreeCloudTheme

/** The icons of the app, from Phosphor: third_party/phosphor. */
internal object Glyph {
    private fun glyph(name: String, path: String): ImageVector = ImageVector.Builder(name, 24.dp, 24.dp, 256f, 256f).addPath(addPathNodes(path), fill = SolidColor(Color.Black)).build()
    val home = glyph("home", GlyphArt.HOME)
    val homeFull = glyph("homeFull", GlyphArt.HOME_FULL)
    val folder = glyph("folder", GlyphArt.FOLDER)
    val folderFull = glyph("folderFull", GlyphArt.FOLDER_FULL)
    val media = glyph("media", GlyphArt.MEDIA)
    val mediaFull = glyph("mediaFull", GlyphArt.MEDIA_FULL)
    val star = glyph("star", GlyphArt.STAR)
    val starred = glyph("starred", GlyphArt.STARRED)
    val menu = glyph("menu", GlyphArt.MENU)
    val menuFull = glyph("menuFull", GlyphArt.MENU_FULL)
    val dashboard = glyph("dashboard", GlyphArt.DASHBOARD)
    val filter = glyph("filter", GlyphArt.FILTER)
    val view = glyph("view", GlyphArt.VIEW)
    val palette = glyph("palette", GlyphArt.PALETTE)
    val clock = glyph("clock", GlyphArt.CLOCK)
    val users = glyph("users", GlyphArt.USERS)
    val people = glyph("people", GlyphArt.PEOPLE)
    val trash = glyph("trash", GlyphArt.TRASH)
    val plus = glyph("plus", GlyphArt.PLUS)
    val upload = glyph("upload", GlyphArt.UPLOAD)
    val download = glyph("download", GlyphArt.DOWNLOAD)
    val search = glyph("search", GlyphArt.SEARCH)
    val user = glyph("user", GlyphArt.USER)
    val more = glyph("more", GlyphArt.MORE)
    val moreWide = glyph("moreWide", GlyphArt.MORE_WIDE)
    val close = glyph("close", GlyphArt.CLOSE)
    val edit = glyph("edit", GlyphArt.EDIT)
    val back = glyph("back", GlyphArt.BACK)
    val next = glyph("next", GlyphArt.NEXT)
    val info = glyph("info", GlyphArt.INFO)
    val lock = glyph("lock", GlyphArt.LOCK)
    val check = glyph("check", GlyphArt.CHECK)
    val shield = glyph("shield", GlyphArt.SHIELD)
    val restore = glyph("restore", GlyphArt.RESTORE)
    val move = glyph("move", GlyphArt.MOVE)
    val open = glyph("open", GlyphArt.OPEN)
    val leave = glyph("leave", GlyphArt.LEAVE)
    val image = glyph("image", GlyphArt.IMAGE)
    val video = glyph("video", GlyphArt.VIDEO)
    val audio = glyph("audio", GlyphArt.AUDIO)
    val text = glyph("text", GlyphArt.TEXT)
    val sheet = glyph("sheet", GlyphArt.SHEET)
    val slides = glyph("slides", GlyphArt.SLIDES)
    val archive = glyph("archive", GlyphArt.ARCHIVE)
    val code = glyph("code", GlyphArt.CODE)
    val file = glyph("file", GlyphArt.FILE)
    val share = glyph("share", GlyphArt.SHARE)
    val newFolder = glyph("newFolder", GlyphArt.NEW_FOLDER)
    val gear = glyph("gear", GlyphArt.GEAR)
    val play = glyph("play", GlyphArt.PLAY)
    val album = glyph("album", GlyphArt.ALBUM)
    val sync = glyph("sync", GlyphArt.SYNC)
    val syncing = glyph("syncing", GlyphArt.SYNCING)
    val cloud = glyph("cloud", GlyphArt.CLOUD)
    val phone = glyph("phone", GlyphArt.PHONE)
    val waiting = glyph("waiting", GlyphArt.WAITING)
    val paused = glyph("paused", GlyphArt.PAUSED)
    val warning = glyph("warning", GlyphArt.WARNING)
    val arrowDown = glyph("arrowDown", GlyphArt.ARROW_DOWN)
    val arrowUp = glyph("arrowUp", GlyphArt.ARROW_UP)
    val pause = glyph("pause", GlyphArt.PAUSE)
    val goOn = glyph("goOn", GlyphArt.GO_ON)
    val offline = glyph("offline", GlyphArt.OFFLINE)
    val skip = glyph("skip", GlyphArt.SKIP)
    val calendar = glyph("calendar", GlyphArt.CALENDAR)
    val pin = glyph("pin", GlyphArt.PIN)
    val sound = glyph("sound", GlyphArt.SOUND)
    val silent = glyph("silent", GlyphArt.SILENT)
    val wide = glyph("wide", GlyphArt.WIDE)
    val narrow = glyph("narrow", GlyphArt.NARROW)
    val rewind = glyph("rewind", GlyphArt.REWIND)
    val forward = glyph("forward", GlyphArt.FORWARD)
    private val signs = HashMap<String, ImageVector>()
    /** A sign of folders, used elsewhere. */
    fun sign(id: String): ImageVector = signs.getOrPut(id) { glyph(id, SIGNS.getValue(id).path) }
    fun of(type: FileType) = when (type) {
        FileType.Folder -> folder; FileType.Image -> image; FileType.Video -> video; FileType.Audio -> audio; FileType.Sheet -> sheet; FileType.Slides -> slides
        FileType.Pdf, FileType.Document, FileType.Mark -> text; FileType.Archive -> archive; FileType.Code -> code; FileType.File -> file
    }
}
@Composable internal fun Sign(glyph: ImageVector, size: Dp = 24.dp, tint: Color = LocalContentColor.current, label: String? = null) = Icon(glyph, label, Modifier.size(size), tint)

/** Kinds of files can be told apart at a glance; the shape says the same as the color. */
@Composable internal fun typeColor(type: FileType): Color {
    val seed = when (type) {
        FileType.Folder -> return MaterialTheme.colorScheme.primary
        FileType.Image -> Color(0xFFC4602D); FileType.Video -> Color(0xFFB3427F); FileType.Audio -> Color(0xFF7A55C7); FileType.Pdf -> Color(0xFFC93B3B)
        FileType.Sheet -> Color(0xFF2E8B57); FileType.Slides -> Color(0xFFC77A12); FileType.Document -> Color(0xFF2F6FC4); FileType.Mark -> Color(0xFF5B4BB5)
        FileType.Archive -> Color(0xFF8A6A3B); FileType.Code, FileType.File -> return MaterialTheme.colorScheme.onSurfaceVariant
    }
    val onDark = MaterialTheme.colorScheme.surface.let { it.red + it.green + it.blue < 1.5f }
    return lerp(seed, if (onDark) Color.White else Color.Black, if (onDark) .4f else .12f)
}

private fun DrawScope.fit(width: Float, height: Float, draw: DrawScope.() -> Unit) {
    val s = minOf(size.width / width, size.height / height)
    translate((size.width - width * s) / 2, (size.height - height * s) / 2) { scale(s, s, Offset.Zero, draw) }
}
private fun path(d: String): Path = PathParser().parsePathString(d).toPath()

/** Drive's own icon, a copy of icon-256.png in brand-assets, products/drive/raster. */
@Composable internal fun DriveMark(modifier: Modifier = Modifier, size: Dp = 48.dp) =
    Image(painterResource(R.drawable.icon_whole), null, modifier.size(size))
/** The picture of the sign-in page: things people keep, in a folder with a lock. The same as on the web. */
@Composable internal fun Artwork(modifier: Modifier = Modifier) {
    val brand = MaterialTheme.colorScheme.primary
    val on = MaterialTheme.colorScheme.onPrimary
    val paper = GoreeCloudTheme.colors.surface
    Box(modifier) {
        Canvas(Modifier.matchParentSize()) {
            fit(400f, 330f) {
                translate(-40f, -10f) {
                    drawRoundRect(brand.copy(alpha = .14f), Offset(96f, 60f), Size(288f, 250f), CornerRadius(28f))
                    rotate(-7f, Offset(200f, 160f)) {
                        drawRoundRect(paper, Offset(140f, 28f), Size(120f, 156f), CornerRadius(14f))
                        for ((y, w) in listOf(66f to 72f, 90f to 72f, 114f to 44f)) drawLine(lerp(paper, brand, .45f), Offset(164f, y), Offset(164f + w, y), 8f, StrokeCap.Round)
                    }
                    rotate(8f, Offset(300f, 160f)) {
                        drawRoundRect(Color(0xFFF3B661), Offset(236f, 54f), Size(132f, 132f), CornerRadius(16f))
                        drawCircle(Color(0xFFFFF4DC), 13f, Offset(276f, 94f))
                        drawPath(path("M250 170l34-42 22 25 18-21 30 38z"), Color(0xFFC4602D))
                    }
                    drawPath(path("M64 168a24 24 0 0 1 24-24h88c8 0 15 3 20 9l12 13c4 4 9 6 15 6h169a24 24 0 0 1 24 24v112a24 24 0 0 1-24 24H88a24 24 0 0 1-24-24z"), brand)
                    drawRect(on.copy(alpha = .14f), Offset(64f, 212f), Size(352f, 16f))
                    drawRoundRect(on, Offset(204f, 262f), Size(72f, 50f), CornerRadius(14f))
                    drawPath(path("M220 262v-10a20 20 0 0 1 40 0v10"), on, style = Stroke(9f))
                    drawCircle(brand, 6f, Offset(240f, 287f))
                }
            }
        }
    }
}
