// SPDX-License-Identifier: Apache-2.0
package com.goreecloud.drive

import java.util.Locale

/** One right as the server lists it. role: view, edit or other. kind: person, group or link. */
internal data class Right(val permission: String, val role: String, val kind: String, val id: String, val name: String, val created: Long? = null, val until: Long? = null)
internal data class Way(val place: String, val name: String, val direct: Boolean, val permission: String, val role: String, val why: String, val stop: String)
internal data class Reach(val kind: String, val id: String, val name: String, val role: String, val ways: List<Way>)
internal data class Mark(val id: String, val name: String, val you: Boolean = false)
internal data class Level(val name: String, val folder: Boolean, val note: String, val marks: List<Mark>)
internal data class Access(val item: String, val title: String, val levels: List<Level>, val others: List<Reach>, val members: String?) {
    val link: Boolean get() = others.any { it.kind == "link" }
}
internal fun roleLabel(role: String) = when (role) { "view" -> "Can view"; "edit" -> "Can change"; else -> "Other access" }

private fun listed(names: List<String>) = if (names.size < 2) names.joinToString("") else names.dropLast(1).joinToString(", ") + " and " + names.last()

/**
 * Who can open an item, and why, in words. The same as lens.mjs of the web client. It
 * decides nothing. above: the folders on the way, the outermost first, each with its
 * rights. members: the name of a space that belongs to several people. day: a date in words.
 */
internal fun explainAccess(item: Item, own: List<Right>, above: List<Pair<Step, List<Right>>>, members: String? = null, day: (Long) -> String): Access {
    val people = (own + above.flatMap { it.second }).filter { it.kind == "person" }.distinctBy { it.id }
    fun first(name: String) = name.substringBefore(' ')
    // The first name is enough where nobody else has the same one.
    fun call(r: Right) = when (r.kind) {
        "group" -> "the group ${r.name}"
        "link" -> "everyone with the link"
        else -> if (people.count { first(it.name) == first(r.name) } > 1) r.name else first(r.name)
    }
    val what = if (item.kind == Kind.Folder) "folder" else "file"
    val mine = if (members != null) "Everyone in $members" else "You"
    val found = LinkedHashMap<String, Reach>()
    val places = above.map { Triple(it.first, it.second, false) } + Triple(Step(item.id, item.name), own, true)
    val levels = places.mapIndexed { index, (step, rights, direct) ->
        val names = (if (index == 0) listOf(mine) else emptyList()) + rights.map(::call)
        val marks = (if (index == 0 && members == null) listOf(Mark("", "You", true)) else emptyList()) + rights.map { Mark(it.id, it.name) }
        for (r in rights) {
            val key = r.kind + " " + r.id
            val way = Way(step.id, step.name, direct, r.permission, r.role,
                (if (r.kind == "link") "A link opens " else "You shared ") + (if (direct) "only this $what" else step.name) + (r.created?.let { " on " + day(it) } ?: "") + "." + (r.until?.let { " Ends on ${day(it)}." } ?: ""),
                if (r.kind == "link") "Delete the link" else "Stop sharing " + if (direct) "this $what" else step.name)
            val ways = found[key]?.ways.orEmpty() + way
            found[key] = Reach(r.kind, r.id, r.name, listOf("edit", "view").firstOrNull { role -> ways.any { it.role == role } } ?: "other", ways)
        }
        val note = when {
            names.isEmpty() -> "Adds nobody"
            names.size > 4 || names.size > 1 && members != null && index == 0 -> "${names.size} come in here"
            names == listOf("You") -> "You come in here"
            else -> listed(names) + (if (names.size == 1) " comes" else " come") + " in here"
        }
        Level(step.name, !direct || item.kind == Kind.Folder, note, marks)
    }
    // Folders in the middle which add nobody say nothing. A long way is shortened.
    val quiet = levels.filterIndexed { i, l -> i > 0 && i < levels.lastIndex && l.note == "Adds nobody" }
    val short = if (quiet.size <= 2) levels else levels.filter { l -> quiet.none { it === l } || l === quiet[0] }.map { if (it === quiet[0]) it.copy(name = "${quiet.size} folders", note = "Add nobody") else it }
    val others = found.values.toList()
    val title = when {
        others.isEmpty() -> if (members != null) "$mine can open this" else "Only you can open this"
        members == null && others.all { it.kind == "person" } -> "${others.size + 1} people can open this"
        else -> "$mine and others can open this"
    }
    return Access(item.id, title, short, others, members)
}
/** What stopping one right leads to. */
internal fun stopQuestion(person: Reach, way: Way): String {
    if (person.kind == "link") return "The link stops working for everyone."
    val who = if (person.kind == "group") "The group ${person.name}" else person.name
    val left = person.ways.firstOrNull { it !== way }
    if (left != null) return "$who can still open it, because you shared " + (if (left.direct) "this as well" else "${left.name} as well") + "."
    return if (way.direct) "$who cannot open it any more." else "$who cannot open anything in ${way.name} any more."
}
/** Two letters, and a color which is the same for a person everywhere, also on the web. */
internal fun initials(name: String): String {
    val words = name.split(Regex("[\\s.@_-]+")).filter { w -> w.any { it.isLetterOrDigit() } }
    return (if (words.size > 1) listOf(words.first(), words.last()) else words).joinToString("") { w -> w.first { it.isLetterOrDigit() }.toString() }.uppercase(Locale.ROOT).ifEmpty { "?" }
}
internal fun tone(id: String): Int { var n = 0; for (c in id.codePoints()) n = (n * 31 + c) % 9973; return n % 6 }
