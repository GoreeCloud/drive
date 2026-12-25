// SPDX-License-Identifier: Apache-2.0
package com.goreecloud.drive

import androidx.compose.foundation.Canvas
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
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.graphics.vector.addPathNodes
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.goreecloud.ui.material3.GoreeCloudTheme

/** The icons of GC UI (third_party/gc-ui/src/icons.js); star, sort, move and open are Drive's own, in the same style. */
internal object Glyph {
    private fun ring(x: Double, y: Double, r: Double) = "M${x - r} ${y}a$r $r 0 1 0 ${2 * r} 0a$r $r 0 1 0 ${-2 * r} 0z"
    private fun glyph(name: String, path: String, filled: Boolean = false): ImageVector =
        ImageVector.Builder(name, 24.dp, 24.dp, 24f, 24f).addPath(addPathNodes(path), fill = if (filled) SolidColor(Color.Black) else null,
            stroke = SolidColor(Color.Black), strokeLineWidth = 1.8f, strokeLineCap = StrokeCap.Round, strokeLineJoin = StrokeJoin.Round).build()
    val folder = glyph("folder", "M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z")
    val clock = glyph("clock", ring(12.0, 12.0, 9.0) + "M12 7v5l4 2")
    private const val STAR = "M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"
    val star = glyph("star", STAR)
    val starred = glyph("starred", STAR, true)
    val users = glyph("users", ring(9.0, 8.0, 3.0) + "M2 20c0-4 2.5-6 7-6s7 2 7 6M17 5a3 3 0 0 1 0 6M18 14c2.5.3 4 2.3 4 5")
    val trash = glyph("trash", "M4 7h16M9 7V4h6v3m3 0-1 14H7L6 7M10 11v6M14 11v6")
    val plus = glyph("plus", "M12 4v16M4 12h16")
    val upload = glyph("upload", "M12 17V4m-5 5 5-5 5 5M4 17v4h16v-4")
    val download = glyph("download", "M12 3v13m-5-5 5 5 5-5M4 18v3h16v-3")
    val search = glyph("search", ring(10.8, 10.8, 6.8) + "M16 16l5 5")
    val user = glyph("user", ring(12.0, 8.0, 4.0) + "M4 21c.5-4.5 3-7 8-7s7.5 2.5 8 7")
    val more = glyph("more", ring(12.0, 5.0, .7) + ring(12.0, 12.0, .7) + ring(12.0, 19.0, .7), true)
    val close = glyph("close", "M5 5l14 14M19 5 5 19")
    val edit = glyph("edit", "m4 16-1 5 5-1L20 8l-4-4L4 16zM13 7l4 4")
    val back = glyph("back", "M20 12H4m6-6-6 6 6 6")
    val next = glyph("next", "m9 6 6 6-6 6")
    val info = glyph("info", ring(12.0, 12.0, 9.0) + "M12 11v6M12 7.500h.01")
    val lock = glyph("lock", "M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3")
    val check = glyph("check", "m4 12 5 5L20 6")
    val shield = glyph("shield", "M12 2 4 5v6c0 5 3.3 8.5 8 11 4.7-2.5 8-6 8-11V5zm-3.5 10 2.5 2.5 4.5-5")
    val restore = glyph("restore", "M4 12a8 8 0 1 0 2.4-5.7L4 8.6M4 4v4.6h4.6")
    val sort = glyph("sort", "M4 7h16M4 12h11M4 17h6")
    val move = glyph("move", "M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM8 14h8m-3-3 3 3-3 3")
    val open = glyph("open", "M14 4h6v6M20 4l-9 9M10 5H5a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1v-5")
    val leave = glyph("leave", "M10 4H5v16h5M14 8l5 4-5 4M19 12H9")
    val image = glyph("image", "M4 4h16v16H4zM4 17l5-6 4 4 3-3 4 5" + ring(15.5, 8.5, 1.5))
    val video = glyph("video", "M3 6h13v12H3zM16 11l5-3v8l-5-3z")
    val audio = glyph("audio", "M9 18V5l11-2v13" + ring(6.5, 18.0, 2.5) + ring(17.5, 16.0, 2.5))
    val text = glyph("text", "M6 2h8l5 5v15H6zM14 2v6h5M9 13h7M9 17h5")
    val sheet = glyph("sheet", "M4 4h16v16H4zM4 10h16M4 15h16M10 10v10")
    val slides = glyph("slides", "M3 4h18v12H3zM12 16v5M8 21h8")
    val archive = glyph("archive", "M3 4h18v5H3zM5 9v11h14V9M10 13h4")
    val code = glyph("code", "m8 7-5 5 5 5M16 7l5 5-5 5")
    val file = glyph("file", "M6 2h8l5 5v15H6zM14 2v6h5")
    fun of(type: FileType) = when (type) {
        FileType.Folder -> folder; FileType.Image -> image; FileType.Video -> video; FileType.Audio -> audio; FileType.Sheet -> sheet; FileType.Slides -> slides
        FileType.Pdf, FileType.Document -> text; FileType.Archive -> archive; FileType.Code -> code; FileType.File -> file
    }
}
@Composable internal fun Sign(glyph: ImageVector, size: Dp = 24.dp, tint: Color = LocalContentColor.current, label: String? = null) = Icon(glyph, label, Modifier.size(size), tint)

/** Kinds of files can be told apart at a glance; the shape says the same as the color. */
@Composable internal fun typeColor(type: FileType): Color {
    val seed = when (type) {
        FileType.Folder -> return MaterialTheme.colorScheme.primary
        FileType.Image -> Color(0xFFC4602D); FileType.Video -> Color(0xFFB3427F); FileType.Audio -> Color(0xFF7A55C7); FileType.Pdf -> Color(0xFFC93B3B)
        FileType.Sheet -> Color(0xFF2E8B57); FileType.Slides -> Color(0xFFC77A12); FileType.Document -> Color(0xFF2F6FC4)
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

/** Drive's own icon (third_party/brand-assets/app-icon.svg). */
@Composable internal fun DriveMark(modifier: Modifier = Modifier, size: Dp = 48.dp) = Canvas(modifier.size(size)) {
    fit(120f, 120f) {
        drawRoundRect(Color(0xFF00505E), size = Size(120f, 120f), cornerRadius = CornerRadius(28f))
        translate(-4f, -4f) {
            drawPath(path("M36 98A24 24 0 0 1 29 51A34 34 0 0 1 93 43A28 28 0 0 1 94 98Z"), Color.White)
            drawRoundRect(Color(0xFF007A8A), Offset(33f, 60f), Size(62f, 26f), CornerRadius(8f))
            drawLine(Color.White, Offset(44f, 73f), Offset(61f, 73f), 6f, StrokeCap.Round)
            drawCircle(Color.White, 4f, Offset(74f, 73f)); drawCircle(Color(0xFFFFC958), 4f, Offset(86f, 73f))
        }
    }
}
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
