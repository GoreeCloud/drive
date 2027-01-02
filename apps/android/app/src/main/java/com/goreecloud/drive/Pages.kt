// SPDX-License-Identifier: Apache-2.0
package com.goreecloud.drive

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.goreecloud.ui.material3.GoreeButtonVariant
import com.goreecloud.ui.material3.GoreeExpressiveButton

// Pages of the details: sharing with someone, and earlier versions of a file. ----------------

/** items: one thing, or several which the same person gets. */
@Composable internal fun SharePage(model: DriveModel, items: List<Item>) {
    val item = items[0]; val several = items.size > 1
    var edit by rememberSaveable(item.id) { mutableStateOf(false) }
    var text by rememberSaveable(item.id) { mutableStateOf("") }
    val focus = LocalFocusManager.current
    val find = { if (text.trim().length >= 3) { focus.clearFocus(); model.findPeople(text) } }
    LaunchedEffect(item.id) { model.clearPeople() }
    Big("Share with someone", Modifier.padding(top = 4.dp, bottom = 12.dp))
    Column(Modifier.selectableGroup()) {
        val folder = !several && item.kind == Kind.Folder
        Pick("Can view", if (several) "Look at them and save copies" else "Look at it and save a copy", !edit) { edit = false }
        Pick("Can change", if (folder) "Also add, rename and delete what is in it" else if (several) "Also change, rename and delete them" else "Also replace, rename and delete it", edit) { edit = true }
    }
    OutlinedTextField(text, { text = it.take(100) }, Modifier.fillMaxWidth().padding(top = 12.dp).testTag("person"), singleLine = true, shape = RoundedCornerShape(26.dp),
        label = { Text("Name of the person") }, trailingIcon = { IconButton(find, enabled = text.trim().length >= 3) { Sign(Glyph.search, label = "Search") } },
        keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, imeAction = ImeAction.Search), keyboardActions = KeyboardActions(onSearch = { find() }))
    Soft("At least three letters. People who have signed in to Drive once can be found by their name.", Modifier.padding(start = 18.dp, end = 18.dp, top = 8.dp, bottom = 14.dp))
    val people = model.people
    if (people != null) {
        if (people.isEmpty()) Text("Nobody with this name was found.", Modifier.padding(bottom = 14.dp).semantics { liveRegion = LiveRegionMode.Polite }, fontWeight = FontWeight.SemiBold)
        Rule()
        for (person in people) {
            val already = person.id in model.sharedWith || !several && model.access?.others?.find { it.kind == "person" && it.id == person.id }?.ways?.any { it.direct } == true
            Row(Modifier.fillMaxWidth().heightIn(min = 68.dp), verticalAlignment = Alignment.CenterVertically) {
                Face(Mark(person.id, person.name), "", 42.dp)
                Text(person.name, Modifier.weight(1f).padding(horizontal = 14.dp), style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.SemiBold)
                if (already) Soft("Has access") else GoreeExpressiveButton("Share", { model.shareWith(items, person, edit) }, Modifier.semantics { contentDescription = "Share with ${person.name}" }, GoreeButtonVariant.Tonal, enabled = model.working.isEmpty())
            }
            Rule()
        }
    }
    Row(Modifier.fillMaxWidth().padding(vertical = 14.dp)) {
        Sign(Glyph.lock, 20.dp, MaterialTheme.colorScheme.onSurfaceVariant); Spacer(Modifier.width(12.dp))
        Soft("Only the people you choose get access. Drive makes no open links.", Modifier.weight(1f))
    }
}
@Composable internal fun VersionsPage(model: DriveModel, doors: Doors, item: Item) {
    val context = LocalContext.current
    var asked by remember { mutableStateOf<Version?>(null) }
    Big("Earlier versions", Modifier.padding(top = 4.dp))
    Soft("When a file gets new content, what it had before is kept here" + (model.versionDays?.let { if (it == 1) " for 1 day." else " for $it days." } ?: "."), Modifier.padding(top = 4.dp, bottom = 14.dp))
    Rule()
    Entry("Now", item.size) { item.modified?.let { Soft("Since " + whenText(context, it).replaceFirstChar { c -> c.lowercase() }) }; Spacer(Modifier.height(6.dp)) }
    for (v in model.versions.orEmpty()) Entry(whenText(context, v.saved), v.size) {
        val time = whenText(context, v.saved)
        Row(Modifier.offset(x = (-12).dp)) {
            val colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.primary)
            TextButton({ doors.save(item.copy(name = versionName(item.name, v.saved), size = v.size, version = v.key)) }, Modifier.heightIn(min = 48.dp).semantics { contentDescription = "Save a copy of the version of $time" }, colors = colors) { Text("Save a copy", fontWeight = FontWeight.SemiBold, fontSize = 15.sp) }
            TextButton({ asked = v }, Modifier.heightIn(min = 48.dp).semantics { contentDescription = "Restore the version of $time" }, enabled = model.working.isEmpty(), colors = colors) { Text("Restore", fontWeight = FontWeight.SemiBold, fontSize = 15.sp) }
        }
    }
    Soft("Restoring a version keeps the present one as well, so it can be undone.", Modifier.padding(top = 14.dp))
    asked?.let { v ->
        Confirm("Restore this version?", "“${item.name}” gets the content of ${whenText(context, v.saved).replaceFirstChar { c -> c.lowercase() }} again. What it has now is kept as an earlier version.", "Restore", { asked = null }, "Cancel", false) { asked = null; model.restoreVersion(item, v) }
    }
}
@Composable private fun Entry(title: String, size: Long?, content: @Composable ColumnScope.() -> Unit) {
    Column(Modifier.fillMaxWidth().padding(top = 14.dp, bottom = 4.dp)) {
        Row(Modifier.fillMaxWidth()) { Text(title, Modifier.weight(1f).alignByBaseline(), style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.SemiBold); if (size != null) Soft(formatSize(size), Modifier.alignByBaseline()) }
        content()
    }
    Rule()
}
