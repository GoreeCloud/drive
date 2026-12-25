// SPDX-License-Identifier: Apache-2.0
package com.goreecloud.drive

import java.net.URI
import java.net.URLDecoder
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class SignInTest {
    private var now = 1_800_000_000_000L
    private val server = FixtureDrive { now }
    private val signIn = SignIn(server) { now }
    private fun fails(code: String, action: () -> Unit) = assertThrows(DriveFailure::class.java) { action() }.also { assertEquals(it.message, code, it.code) }
    private fun fields(url: String) = url.substringAfter('?').split('&').associate { it.substringBefore('=') to URLDecoder.decode(it.substringAfter('='), "UTF-8") }
    private fun started(): Triple<Provider, PendingSignIn, Map<String, String>> {
        val provider = signIn.discover(server.origin); val (url, pending) = signIn.begin(provider)
        server.nonce = pending.nonce
        server.expected = mapOf("grant_type" to "authorization_code", "code" to "the code", "redirect_uri" to REDIRECT, "code_verifier" to pending.verifier)
        return Triple(provider, pending, fields(url))
    }
    private fun answer(p: PendingSignIn, more: String = "code=the+code") = "$REDIRECT?state=${p.state}&$more"

    @Test fun knownValueOfTheSpecification() = assertEquals("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM", challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"))
    @Test fun signsInWithProofAndWithoutASecret() {
        val (provider, pending, query) = started()
        assertEquals("S256", query["code_challenge_method"]); assertEquals(challenge(pending.verifier), query["code_challenge"])
        assertEquals("openid profile offline_access", query["scope"]); assertEquals(REDIRECT, query["redirect_uri"])
        assertFalse(query.values.any { pending.verifier in it }); assertTrue(pending.verifier.length >= 43 && pending.state != pending.nonce)
        assertEquals(pending, PendingSignIn.load(pending.save()))
        val account = signIn.complete(provider, PendingSignIn.load(pending.save()), answer(pending))
        assertEquals("Alex Example", account.name); assertEquals("person-1", account.subject); assertEquals(server.access, account.access)
        assertEquals(now + 240_000, account.renewAt)
        assertTrue(fields(signIn.begin(provider).first)["state"] != query["state"])
    }
    @Test fun answersThatWereNotAskedForAreRefused() {
        val (provider, pending, _) = started(); val before = server.calls.size
        for (text in listOf("$REDIRECT?state=wrong&code=the+code", "$REDIRECT?code=the+code", REDIRECT, "other:/signed-in?state=${pending.state}&code=the+code",
            answer(pending, "error=access_denied"), answer(pending, "code="), answer(pending, "code=a&code=b"), answer(pending, "code=the+code&state=${pending.state}"), answer(pending, "code=the+code&iss=https%3A%2F%2Fevil.example")))
            fails("refused") { signIn.complete(provider, pending, text) }
        fails("refused") { signIn.complete(provider, null, answer(pending)) }
        fails("refused") { signIn.complete(provider, pending.copy(issuer = "https://evil.example"), answer(pending)) }
        now += 11 * 60 * 1000; fails("refused") { signIn.complete(provider, pending, answer(pending)) }
        assertEquals(before, server.calls.size)
    }
    @Test fun identityHasToMatch() {
        for (change in listOf<(JSONObject) -> Unit>({ it.put("nonce", "other") }, { it.remove("nonce") }, { it.put("iss", "https://evil.example") }, { it.put("aud", "another") }, { it.put("aud", org.json.JSONArray(listOf("drive-client", "another"))) },
            { it.put("exp", 1) }, { it.put("iat", 4_000_000_000L) }, { it.remove("sub") })) {
            val (provider, pending, _) = started(); val token = server.idToken(change)
            server.fault = { if (it.url.host == "id.fixture.test") HttpAnswer(200, mapOf("Content-Type" to listOf("application/json")), """{"access_token":"a.b","token_type":"Bearer","expires_in":300,"id_token":"$token"}""".toByteArray()) else null }
            fails("refused") { signIn.complete(provider, pending, answer(pending)) }; server.fault = null
        }
    }
    @Test fun configurationsWithoutProtectionAreRefused() {
        fun with(path: String, body: String) { server.fault = { if (it.url.path == path) HttpAnswer(200, mapOf("Content-Type" to listOf("application/json")), body.toByteArray()) else null }; fails("invalid") { signIn.discover(server.origin) } }
        val base = """"issuer":"${server.provider}/o/drive/","authorization_endpoint":"${server.provider}/a","token_endpoint":"""
        with("/.well-known/openid-configuration", "{$base\"http://id.fixture.test/token\"}"); with("/.well-known/openid-configuration", "{$base\"${server.provider}/t\",\"code_challenge_methods_supported\":[\"plain\"]}")
        with("/.well-known/openid-configuration", """{"issuer":"https://evil.example"}"""); with("/.well-known/webfinger", "{}")
        server.fault = { HttpAnswer(404, emptyMap()) }; fails("invalid") { signIn.discover(server.origin) }
        server.fault = { FixtureDrive.offline() }; fails("network") { signIn.discover(server.origin) }
    }
    private fun account() = started().let { (provider, pending, _) -> signIn.complete(provider, pending, answer(pending)) }.also { server.expected = emptyMap() }
    @Test fun theSessionIsRenewedInTimeAndKeptFirst() {
        val first = account(); val kept = mutableListOf<Account>()
        val tokens = Tokens(signIn, null, first, { kept += it }) { now }
        assertEquals(first.access, tokens.current()); assertTrue(kept.isEmpty())
        now += 250_000
        // While the current one is still valid, an outage does not matter.
        server.fault = { FixtureDrive.offline() }; assertEquals(first.access, tokens.current()); server.fault = null
        assertEquals("access.renewed-1", tokens.current()); assertEquals("refresh-1", kept.single().refresh); assertEquals("access.renewed-1", tokens.current()); assertEquals(1, server.renewals)
        now += 400_000; server.fault = { FixtureDrive.offline() }; fails("network") { tokens.current() }; server.fault = null
        assertEquals("access.renewed-2", tokens.current())
    }
    @Test fun aSessionEndsForGood() {
        val first = account(); server.refresh = "revoked elsewhere"; now += 250_000
        val tokens = Tokens(signIn, null, first, {}) { now }
        fails("session") { tokens.current() }; server.refresh = first.refresh!!; fails("session") { tokens.current() }
        val other = Tokens(signIn, null, first.copy(refresh = server.refresh), {}) { now }; server.subject = "person-2"; fails("session") { other.current() }
        val moved = Tokens(signIn, null, first.copy(issuer = "https://old.example"), {}) { now }; fails("session") { moved.current() }
        assertEquals(URI("https://drive.fixture.test"), server.origin)
    }
    @Test fun aRenewalSurvivesAnInterruptionButNotTheSignOut() {
        val first = account(); val kept = mutableListOf<Account>(); now += 250_000
        val tokens = Tokens(signIn, null, first, { kept += it }) { now }
        // The person leaves a list while the provider has already used up the old renewal.
        server.lost = { if (it.url.path == "/token") Thread.sleep(200) }
        val reader = Thread { try { tokens.current() } catch (_: Exception) {} }.apply { start(); Thread.sleep(80); interrupt(); join() }
        assertFalse(reader.isAlive); assertEquals("refresh-1", kept.single().refresh); assertEquals("access.renewed-1", tokens.current())
        now += 400_000; server.fault = { if (it.url.path == "/token") tokens.end(); null }
        fails("session") { tokens.current() }; assertEquals(1, kept.size); fails("session") { tokens.current() }
    }
    @Test fun signingOutEndsTheSessionAtTheProvider() {
        val first = account(); var wiped = 0
        assertTrue(Tokens(signIn, null, first, {}) { now }.revoke { wiped++ }); assertEquals("ended", server.refresh); assertEquals(1, wiped)
        server.refresh = first.refresh!!; server.fault = { FixtureDrive.offline() }
        val tokens = Tokens(signIn, null, first, {}) { now }
        // Gone from the phone also without a connection, and the person is told the difference.
        assertFalse(tokens.revoke { wiped++ }); assertEquals(2, wiped); server.fault = null; fails("session") { tokens.current() }
    }
}
