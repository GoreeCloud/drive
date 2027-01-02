// SPDX-License-Identifier: Apache-2.0
package com.goreecloud.drive

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import java.io.File
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import org.json.JSONObject

/**
 * Keeps the session on the phone, so that people stay signed in. The key never leaves the
 * Android Keystore; the file is not part of backups. Only the renewal token is stored, no
 * access token and no password.
 */
internal interface Vault {
    fun account(): Account?
    fun keep(account: Account?)
    fun pending(): PendingSignIn?
    fun keep(pending: PendingSignIn?)
}
internal class KeystoreVault(context: Context) : Vault {
    private val folder = File(context.noBackupFilesDir, "session").apply { mkdirs() }
    private fun key(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply {
            init(KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setKeySize(256).build())
        }.generateKey()
    }
    @Synchronized private fun write(name: String, text: String?) {
        val file = AtomicFile(File(folder, name))
        if (text == null) { file.delete(); return }
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, key()); updateAAD(name.toByteArray()) }
        val sealed = cipher.iv + cipher.doFinal(text.toByteArray())
        val out = file.startWrite()
        try { out.write(sealed); file.finishWrite(out) } catch (e: Exception) { file.failWrite(out); throw e }
    }
    // What cannot be read any more, for example after the lock screen was reset, counts as signed out.
    @Synchronized private fun read(name: String): String? = try {
        val sealed = AtomicFile(File(folder, name)).readFully()
        Cipher.getInstance("AES/GCM/NoPadding").run {
            init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, sealed, 0, IV)); updateAAD(name.toByteArray())
            String(doFinal(sealed, IV, sealed.size - IV))
        }
    } catch (_: Exception) { null }

    override fun account(): Account? = read("account")?.let { text ->
        try { JSONObject(text).run { Account(getString("origin"), getString("issuer"), getString("subject"), getString("name"), "", getString("refresh"), 0, 0) } }
        catch (_: Exception) { null }
    }
    override fun keep(account: Account?) = write("account", account?.refresh?.let { JSONObject(mapOf("origin" to account.origin, "issuer" to account.issuer,
        "subject" to account.subject, "name" to account.name, "refresh" to it)).toString() })
    override fun pending(): PendingSignIn? = read("pending")?.let(PendingSignIn::load)
    override fun keep(pending: PendingSignIn?) = write("pending", pending?.save())
    private companion object { const val ALIAS = "drive-session"; const val IV = 12 }
}

/** Choices of the person. Nothing here is secret. */
internal class Choices(context: Context) {
    private val store = context.getSharedPreferences("choices", Context.MODE_PRIVATE)
    var server: String
        get() = store.getString("server", null) ?: BuildConfig.DEFAULT_SERVER
        set(value) = store.edit().putString("server", value).apply()
    /** Earlier versions kept only the number of the order. */
    var sorting: Sorting
        get() = Sorting.read(store.getString("sorting", null)) ?: Sorting(Order.entries.getOrElse(store.getInt("order", 0)) { Order.Name })
        set(value) = store.edit().putString("sorting", value.write()).apply()
    var view: View
        get() = View.entries.find { it.name == store.getString("view", null) } ?: View.List
        set(value) = store.edit().putString("view", value.name).apply()
    /** Mobile data is not used for files that are kept on the phone. */
    var wifiOnly: Boolean
        get() = store.getBoolean("wifiOnly", true)
        set(value) = store.edit().putBoolean("wifiOnly", value).apply()
    /** Android was asked once whether Drive may show how far files are. */
    var askedNotices: Boolean
        get() = store.getBoolean("askedNotices", false)
        set(value) = store.edit().putBoolean("askedNotices", value).apply()
    private fun table(name: String): JSONObject = try { JSONObject(store.getString(name, null) ?: "{}") } catch (_: Exception) { JSONObject() }
    /** An order for one folder alone. */
    fun sortingOf(folder: String): Sorting? = Sorting.read(table("folders").optString(folder))
    fun sortOnly(folder: String, value: Sorting?) {
        val all = table("folders"); all.remove(folder)
        if (value != null) { while (all.length() >= 200) all.remove(all.keys().next()); all.put(folder, value.write()) }
        store.edit().putString("folders", all.toString()).apply()
    }
    /** When a file was opened here, by its identity. It stays on this phone. */
    val opened: Map<String, Long> get() = table("opened").let { t -> t.keys().asSequence().associateWith { t.optLong(it) } }
    fun openedNow(id: String, at: Long = System.currentTimeMillis()) {
        val all = opened + (id to at)
        store.edit().putString("opened", JSONObject(all.entries.sortedByDescending { it.value }.take(200).associate { it.key to it.value }).toString()).apply()
    }
    /** What belongs to one person goes when that person signs out. */
    fun forget() = store.edit().remove("opened").remove("folders").apply()
    /** The step of the setup guide that comes next. Above the last one it is finished. An interrupted guide goes on there. */
    var guide: Int
        get() = store.getInt("guide", 1)
        set(value) = store.edit().putInt("guide", value).apply()
    var tips: Set<Tip>
        get() = store.getString("tips", null).orEmpty().split(' ').mapNotNull { n -> Tip.entries.find { it.name == n } }.toSet()
        set(value) = store.edit().putString("tips", value.joinToString(" ") { it.name }).apply()
}
