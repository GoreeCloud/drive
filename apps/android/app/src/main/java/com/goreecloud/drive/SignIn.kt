// SPDX-License-Identifier: Apache-2.0
package com.goreecloud.drive

import java.io.IOException
import java.net.URI
import java.net.URLDecoder
import java.net.URLEncoder
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64
import org.json.JSONArray
import org.json.JSONObject

/*
 * Sign-in in the browser of the phone: OpenID Connect authorization code flow with PKCE
 * for a public client (RFC 8252, RFC 7636). Drive never sees the password. The answer
 * comes back through an address only this app is registered for; another app that took it
 * could not use it without the verifier, which never leaves this app.
 */
internal const val REDIRECT = "com.goreecloud.drive:/signed-in"
private const val REL = "http://openid.net/specs/connect/1.0/issuer"
private const val CLIENT = "http://opencloud.eu/ns/oidc/client_id"
private const val SCOPES = "http://opencloud.eu/ns/oidc/scopes"
private const val PENDING_MILLIS = 10 * 60 * 1000L
/** Clocks of a phone and a server differ a little. */
private const val CLOCK_SECONDS = 120L

internal data class Provider(val origin: URI, val issuer: String, val clientId: String, val scopes: List<String>,
    val authorize: String, val token: String, val revoke: String?)
/** What has to survive while the browser is open. */
internal data class PendingSignIn(val origin: String, val issuer: String, val clientId: String, val verifier: String,
    val state: String, val nonce: String, val started: Long) {
    fun save() = JSONObject(mapOf("origin" to origin, "issuer" to issuer, "clientId" to clientId, "verifier" to verifier,
        "state" to state, "nonce" to nonce, "started" to started)).toString()
    companion object {
        fun load(text: String): PendingSignIn? = try {
            JSONObject(text).run { PendingSignIn(getString("origin"), getString("issuer"), getString("clientId"), getString("verifier"),
                getString("state"), getString("nonce"), getLong("started")) }
        } catch (_: Exception) { null }
    }
}
internal data class Account(val origin: String, val issuer: String, val subject: String, val name: String,
    val access: String, val refresh: String?, val renewAt: Long, val expiresAt: Long)

private val random = SecureRandom()
private fun secret(): String = Base64.getUrlEncoder().withoutPadding().encodeToString(ByteArray(32).also(random::nextBytes))
internal fun challenge(verifier: String): String = Base64.getUrlEncoder().withoutPadding()
    .encodeToString(MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray(Charsets.US_ASCII)))
private fun encode(fields: List<Pair<String, String>>) =
    fields.joinToString("&") { (k, v) -> URLEncoder.encode(k, "UTF-8") + "=" + URLEncoder.encode(v, "UTF-8") }
private fun endpoint(value: String?): String? = value?.takeIf {
    try { val u = URI(it); u.scheme == "https" && !u.host.isNullOrBlank() && u.rawUserInfo == null && u.rawFragment == null } catch (_: Exception) { false }
}
private fun cleanName(value: String?): String = value.orEmpty()
    .filterNot { it.code < 32 || it.code == 127 || it.code in 0x202a..0x202e || it.code in 0x2066..0x2069 }.trim().take(100)

internal class SignIn(private val http: Http, private val now: () -> Long = System::currentTimeMillis) {
    private fun get(url: String): HttpAnswer = try { http.send(HttpAsk("GET", URI(url), mapOf("Accept" to "application/json"))) }
        catch (e: IOException) { fail("network", "Drive is not reachable. Check the address and your connection.", e) }

    /** Asks the server itself which provider and client to use. */
    fun discover(origin: URI): Provider {
        val answer = get("$origin/.well-known/webfinger?" + encode(listOf("resource" to origin.toString(), "rel" to REL, "platform" to "android")))
        if (answer.status == 404) fail("invalid", "There is no GoreeCloud Drive at this address.")
        if (answer.status != 200) fail("network", "Sign-in is not available right now.")
        try {
            val finger = parseJson(answer) as JSONObject
            val links = finger.getJSONArray("links")
            val issuer = (0 until links.length()).map { links.getJSONObject(it) }.first { it.text("rel") == REL }.text("href")
            val client = finger.child("properties")?.text(CLIENT)
            val scopes = finger.child("properties")?.opt(SCOPES) as JSONArray
            val list = List(scopes.length()) { scopes.get(it) as String }
            check(endpoint(issuer) != null && !client.isNullOrBlank() && "openid" in list &&
                list.all { s -> s.isNotEmpty() && s.all { it.code in 0x21..0x7e && it != '"' && it != '\\' } })
            val document = get("$origin/.well-known/openid-configuration").also { if (it.status != 200) fail("network", "Sign-in is not available right now.") }
            val config = parseJson(document) as JSONObject
            val methods = config.opt("code_challenge_methods_supported") as? JSONArray
            check(config.text("issuer") == issuer && (methods == null || (0 until methods.length()).any { methods.opt(it) == "S256" }))
            return Provider(origin, issuer!!, client!!, list, checkNotNull(endpoint(config.text("authorization_endpoint"))),
                checkNotNull(endpoint(config.text("token_endpoint"))), endpoint(config.text("revocation_endpoint")))
        } catch (e: DriveFailure) { if (e.code == "network") throw e; fail("invalid", "There is no GoreeCloud Drive at this address.", e) }
        catch (e: Exception) { fail("invalid", "The sign-in of this Drive is not set up correctly.", e) }
    }
    fun begin(provider: Provider): Pair<String, PendingSignIn> {
        val pending = PendingSignIn(provider.origin.toString(), provider.issuer, provider.clientId, secret(), secret(), secret(), now())
        val query = encode(listOf("response_type" to "code", "client_id" to provider.clientId, "redirect_uri" to REDIRECT,
            "scope" to provider.scopes.joinToString(" "), "state" to pending.state, "nonce" to pending.nonce,
            "code_challenge" to challenge(pending.verifier), "code_challenge_method" to "S256"))
        return provider.authorize + (if ('?' in provider.authorize) "&" else "?") + query to pending
    }
    /** "pending" must have been removed from storage before: an answer counts once. */
    fun complete(provider: Provider, pending: PendingSignIn?, answer: String): Account {
        val fields = answer.takeIf { it.startsWith("$REDIRECT?") }?.substringAfter('?')?.substringBefore('#')?.split('&')?.map {
            try { URLDecoder.decode(it.substringBefore('='), "UTF-8") to URLDecoder.decode(it.substringAfter('=', ""), "UTF-8") } catch (_: Exception) { "" to "" }
        }.orEmpty()
        fun field(name: String) = fields.filter { it.first == name }.map { it.second }.singleOrNull()
        val age = now() - (pending?.started ?: 0)
        if (pending == null || age !in 0..PENDING_MILLIS || pending.issuer != provider.issuer || pending.clientId != provider.clientId ||
            pending.origin != provider.origin.toString() || field("state")?.toByteArray()?.let { MessageDigest.isEqual(it, pending.state.toByteArray()) } != true)
            fail("refused", "This sign-in was not started here or has expired. Sign in again.")
        if (field("error") != null) fail("refused", "Sign-in was cancelled or refused.")
        // RFC 9207: the answer has to come from the provider that was asked, if it says so.
        val code = field("code")
        if (code.isNullOrEmpty() || field("iss")?.let { it != provider.issuer } == true) fail("refused", "Sign-in could not be completed. Sign in again.")
        val reply = ask(provider, listOf("grant_type" to "authorization_code", "code" to code, "redirect_uri" to REDIRECT, "code_verifier" to pending.verifier))
            ?: fail("refused", "Sign-in could not be completed. Sign in again.")
        return account(provider, reply, pending.nonce, null)
    }
    /** "network" may be tried again. Everything else ends the session. */
    fun renew(provider: Provider, current: Account): Account {
        val refresh = current.refresh ?: fail("session", "Sign in again.")
        val reply = ask(provider, listOf("grant_type" to "refresh_token", "refresh_token" to refresh)) ?: fail("session", "Your session has ended. Sign in again.")
        return account(provider, reply, null, current)
    }
    /** Ends the session at the provider (RFC 7009). False: it stays there until it expires. */
    fun revoke(provider: Provider, refresh: String): Boolean = provider.revoke != null && try {
        http.send(HttpAsk("POST", URI(provider.revoke), mapOf("Accept" to "application/json", "Content-Type" to "application/x-www-form-urlencoded"),
            encode(listOf("token" to refresh, "token_type_hint" to "refresh_token", "client_id" to provider.clientId)).toByteArray())).status == 200
    } catch (_: IOException) { false } catch (_: DriveFailure) { false }
    private fun ask(provider: Provider, fields: List<Pair<String, String>>): JSONObject? {
        val answer = try {
            http.send(HttpAsk("POST", URI(provider.token), mapOf("Accept" to "application/json", "Content-Type" to "application/x-www-form-urlencoded"),
                encode(fields + ("client_id" to provider.clientId)).toByteArray()))
        } catch (e: IOException) { fail("network", "The sign-in service is not reachable.", e) }
        if (answer.status == 429 || answer.status >= 500) fail("network", "The sign-in service is not available right now.")
        return if (answer.status == 200) try { parseJson(answer) as? JSONObject } catch (_: DriveFailure) { null } else null
    }
    private fun account(provider: Provider, reply: JSONObject, nonce: String?, previous: Account?): Account {
        val refused = { fail("refused", "Sign-in could not be completed. Sign in again.") }
        val access = reply.text("access_token")
        val seconds = reply.whole("expires_in")
        if (access == null || !Regex("[A-Za-z0-9._~+/\\-]{1,16384}={0,2}").matches(access) || reply.text("token_type")?.equals("bearer", true) != true || seconds == null || seconds <= 0) refused()
        val identity = reply.text("id_token")
        if (identity == null && previous == null) refused()
        val claims = identity?.let { claims(it, provider, nonce) ?: refused() }
        val subject = claims?.text("sub") ?: previous!!.subject
        // A renewed session stays with the same person.
        if (previous != null && subject != previous.subject) fail("session", "The sign-in service returned another account. Sign in again.")
        val time = now()
        return Account(provider.origin.toString(), provider.issuer, subject,
            cleanName(claims?.text("name")).ifEmpty { cleanName(claims?.text("preferred_username")) }.ifEmpty { previous?.name.orEmpty() },
            access!!, reply.text("refresh_token") ?: previous?.refresh, time + (seconds!! - minOf(60, seconds / 2)) * 1000, time + seconds * 1000)
    }
    // The token came directly from the provider over TLS, which stands in for the check of
    // its signature here (OpenID Connect Core, 3.1.3.7). It is used for name and identity only;
    // the server checks the access token by itself.
    private fun claims(token: String, provider: Provider, nonce: String?): JSONObject? = try {
        val parts = token.split('.')
        check(parts.size == 3)
        val body = String(Base64.getUrlDecoder().decode(parts[1]), Charsets.UTF_8)
        val c = JSONObject(body)
        val audience = c.opt("aud").let { a -> if (a is JSONArray) List(a.length()) { a.opt(it) } else listOf(a) }
        val seconds = now() / 1000
        c.takeIf {
            c.text("iss") == provider.issuer && provider.clientId in audience && (audience.size == 1 || c.text("azp") == provider.clientId) &&
                !c.text("sub").isNullOrBlank() && (c.whole("exp") ?: 0) > seconds - CLOCK_SECONDS && (c.whole("iat") ?: Long.MAX_VALUE) < seconds + CLOCK_SECONDS &&
                (nonce == null || c.text("nonce") == nonce)
        }
    } catch (_: Exception) { null }
}

/** Hands out the access token of the session and renews it when it is due. */
internal class Tokens(private val signIn: SignIn, @Volatile private var provider: Provider?, first: Account,
    private val keep: (Account) -> Unit, private val now: () -> Long = System::currentTimeMillis) {
    @Volatile private var account: Account? = first
    private var refused: String? = null
    @Volatile private var ended = false
    private val gate = Any()
    val name: String = first.name
    @Synchronized fun current(): String {
        val a = account?.takeIf { !ended } ?: fail("session", "Your session has ended. Sign in again.")
        val time = now()
        if (time < a.renewAt && a.access.isNotEmpty() && a.access != refused) return a.access
        try {
            val p = provider ?: signIn.discover(URI(a.origin)).also { if (it.issuer != a.issuer) fail("session", "The sign-in of this Drive has changed. Sign in again."); provider = it }
            // A provider may accept each renewal only once: the answer must not get lost when the
            // person closes a list, and it is kept before it is used.
            return whole {
                val next = signIn.renew(p, a)
                account = next; refused = null
                synchronized(gate) { if (ended) fail("session", "You are signed out."); keep(next) }
                next.access
            }
        } catch (e: DriveFailure) {
            if (e.code == "network") { if (time < a.expiresAt && a.access.isNotEmpty() && a.access != refused) return a.access; throw e }
            if (e.code == "invalid") fail("network", "The sign-in service is not available right now.", e)
            account = null
            throw if (e.code == "session") e else DriveFailure("session", "Your session has ended. Sign in again.", e)
        }
    }
    /** The server did not accept this token. The next one is a new one. */
    @Synchronized fun reject(token: String) { if (account?.access == token) refused = token }
    internal fun held(): Account? = account
    val alive: Boolean get() = !ended && account != null
    /** Does not wait for a renewal that is under way; its result is not kept any more. */
    fun end() { ended = true }
    fun forget(wipe: () -> Unit) = synchronized(gate) { ended = true; wipe() }
    /** Also at the provider. The session is gone from the phone first, whatever happens there. */
    fun revoke(wipe: () -> Unit): Boolean {
        forget(wipe)
        val a = account ?: return true
        return try { a.refresh == null || signIn.revoke(provider ?: signIn.discover(URI(a.origin)).also { if (it.issuer != a.issuer) return false }, a.refresh) } catch (_: DriveFailure) { false }
    }
    /** Runs to its end even if the caller is interrupted. */
    private fun <T> whole(action: () -> T): T {
        var result: Result<T>? = null
        var interrupted = false
        val thread = Thread { result = runCatching(action) }.apply { isDaemon = true; start() }
        while (true) try { thread.join(); break } catch (_: InterruptedException) { interrupted = true }
        if (interrupted) Thread.currentThread().interrupt()
        return result!!.getOrThrow()
    }
}
