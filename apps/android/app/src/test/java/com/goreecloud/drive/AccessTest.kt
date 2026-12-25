// SPDX-License-Identifier: Apache-2.0
package com.goreecloud.drive

import org.junit.Assert.*
import org.junit.Test

/** The same cases as lens.test.mjs of the web client. */
class AccessTest {
    private val plan = Item("f", "s", "Floor plan.pdf", Kind.File)
    private val robin = Right("1", "edit", "person", "r", "Robin Lane"); private val sam = Right("2", "view", "person", "s", "Sam Patel")
    private fun explain(own: List<Right>, vararg above: Pair<String, List<Right>>, item: Item = plan, members: String? = null) =
        explainAccess(item, own, above.map { Step(it.first.lowercase(), it.first) to it.second }, members) { "day $it" }

    @Test fun eachPersonIsExplainedByThePlaceWhereTheyComeIn() {
        val a = explain(listOf(sam.copy(created = 5)), "House" to listOf(robin), "Kitchen" to emptyList())
        assertEquals("3 people can open this", a.title)
        assertEquals(listOf("You and Robin come in here", "Adds nobody", "Sam comes in here"), a.levels.map { it.note })
        assertEquals(listOf("You shared House.", "You shared only this file on day 5."), a.others.map { it.ways.single().why })
        assertEquals(listOf("Stop sharing House", "Stop sharing this file"), a.others.map { it.ways.single().stop })
        assertEquals("Robin Lane cannot open anything in House any more.", stopQuestion(a.others[0], a.others[0].ways[0]))
        assertEquals("Sam Patel cannot open it any more.", stopQuestion(a.others[1], a.others[1].ways[0]))
    }
    @Test fun tipsComeInOrderAndOnlyWhereTheirControlIs() {
        assertEquals(Tip.New, nextTip(emptySet()) { true }); assertEquals(Tip.Access, nextTip(setOf(Tip.New)) { it == Tip.Access }); assertNull(nextTip(Tip.entries.toSet()) { true }); assertNull(nextTip(emptySet()) { false })
    }
    @Test fun nobodyElse() { val a = explain(emptyList()); assertEquals("Only you can open this", a.title); assertEquals("You come in here", a.levels.single().note) }
    @Test fun twoWaysAreBothNamed() {
        val a = explain(listOf(robin.copy(permission = "9", role = "view")), "House" to listOf(robin))
        assertEquals("2 people can open this", a.title); val r = a.others.single(); assertEquals("edit", r.role)
        assertEquals("Robin Lane can still open it, because you shared House as well.", stopQuestion(r, r.ways[1]))
        assertEquals("Robin Lane can still open it, because you shared this as well.", stopQuestion(r, r.ways[0]))
    }
    @Test fun groupsLinksAndSpacesAreNotCountedAsPeople() {
        val a = explain(listOf(Right("3", "view", "group", "g", "Family"), Right("4", "other", "link", "l", "Link")))
        assertEquals("You and others can open this", a.title); assertTrue(a.link); assertEquals("Delete the link", a.others[1].ways[0].stop)
        val b = explain(emptyList(), members = "Team"); assertEquals("Everyone in Team can open this", b.title); assertEquals("Everyone in Team comes in here", b.levels[0].note)
    }
    @Test fun aLongWayIsShortened() {
        val a = explain(emptyList(), "A" to emptyList(), "B" to emptyList(), "C" to emptyList(), "D" to listOf(sam), "E" to emptyList())
        assertEquals(listOf("A", "3 folders", "D", "Floor plan.pdf"), a.levels.map { it.name })
    }
    @Test fun namesAreShortUnlessTwoShareOne() {
        assertEquals("You, Robin Lane and Robin Patel come in here", explain(listOf(robin, sam.copy(name = "Robin Patel"))).levels.single().note)
        assertEquals("RL", initials("Robin Lane")); assertEquals("B", initials("bob")); assertEquals("AE", initials("alex.example")); assertEquals("?", initials("--")); assertEquals(tone("r"), tone("r")); assertTrue(tone("somebody") in 0..5)
    }
}
