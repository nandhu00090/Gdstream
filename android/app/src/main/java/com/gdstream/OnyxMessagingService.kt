package com.gdstream

import android.content.Context
import android.content.SharedPreferences
import android.os.SystemClock
import com.google.android.gms.tasks.Tasks
import com.google.firebase.FirebaseApp
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import okhttp3.FormBody
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

class OnyxMessagingService : FirebaseMessagingService() {
    override fun onNewToken(token: String) = PushSync.newToken(applicationContext, token)

    // FCM calls this on a worker thread. Complete the notification before returning
    // so Android does not reclaim a cold process midway through the artwork request.
    override fun onMessageReceived(message: RemoteMessage) {
        runCatching { PushSync.receive(applicationContext, message.data) }
    }
}

internal object PushSync {
    private val queue = Executors.newSingleThreadExecutor()
    private val http = OkHttpClient.Builder().followRedirects(false).followSslRedirects(false)
        .callTimeout(4, TimeUnit.SECONDS).build()
    private fun prefs(ctx: Context) = ctx.getSharedPreferences("onyx.push.v1", Context.MODE_PRIVATE)
    private fun encrypted(store: SharedPreferences, name: String) =
        store.getString(name, null)?.let { runCatching { SessionCipher.decrypt(it) }.getOrNull() }

    private class Account(val session: JSONObject, val device: String, val endpoint: String) {
        val uid = session.getString("uid")
        val history = "seen." + pushSelector(uid)
        fun bearer(): String {
            // FirebaseAuth and Onyx's existing REST login do not share a session.
            val user = FirebaseAuth.getInstance().currentUser
            if (user != null && user.uid == uid) {
                return "Bearer " + requireNotNull(Tasks.await(user.getIdToken(false), 2, TimeUnit.SECONDS).token)
            }
            if (session.getLong("expiresAt") > System.currentTimeMillis() + 15000)
                return "Bearer " + session.getString("idToken")
            val url = "https://securetoken.googleapis.com/v1/token".toHttpUrl().newBuilder()
                .addQueryParameter("key", FirebaseApp.getInstance().options.apiKey).build()
            val request = Request.Builder().url(url).post(FormBody.Builder()
                .add("grant_type", "refresh_token").add("refresh_token", session.getString("refreshToken")).build()).build()
            return http.newCall(request).execute().use {
                check(it.isSuccessful)
                val reply = JSONObject(it.peekBody(32768).string())
                check(reply.getString("user_id") == uid)
                "Bearer " + reply.getString("id_token")
            }
        }
    }

    // The endpoint and account record are sealed together only after the vault
    // verified the installation and the login completed its device checks.
    private fun account(store: SharedPreferences): Account? = runCatching {
        val record = JSONObject(encrypted(store, "account") ?: return null)
        Account(JSONObject(SessionCipher.decrypt(record.getString("session"))),
            record.getString("device"), record.getString("endpoint"))
    }.getOrNull()

    private fun post(owner: Account, token: String, register: Boolean) {
        val url = owner.endpoint + if (register) "register" else "unregister"
        val body = JSONObject().put("token", token).put("deviceId", owner.device).toString()
        val request = Request.Builder().url(url).header("Authorization", owner.bearer())
            .post(body.toRequestBody("application/json".toMediaType())).build()
        http.newCall(request).execute().use { check(it.isSuccessful) }
    }

    private fun register(store: SharedPreferences, owner: Account, token: String) {
        if (store.getString("device", null) != owner.device || encrypted(store, "token") != token) return
        val now = System.currentTimeMillis()
        if (now - store.getLong("synced", 0) in 0L until TimeUnit.DAYS.toMillis(1)) return
        // KV can reject a write for one second after another device changed the same UID.
        try { post(owner, token, true) } catch (_: Exception) {
            Thread.sleep(1500)
            if (store.getString("device", null) != owner.device || encrypted(store, "token") != token) return
            post(owner, token, true)
        }
        if (store.getString("device", null) == owner.device) store.edit().putLong("synced", now).apply()
    }

    fun newToken(ctx: Context, token: String) {
        if (token.isBlank()) return
        val store = prefs(ctx)
        runCatching {
            store.edit().putString("token", SessionCipher.encrypt(token)).remove("synced").commit()
            queue.execute { runCatching { account(store)?.let { register(store, it, token) } } }
        }
    }

    @Synchronized fun signedIn(ctx: Context, sealed: String) {
        val endpoint = WorkerAccess.pushEndpoint() ?: return
        val session = JSONObject(SessionCipher.decrypt(sealed))
        check("Bearer " + session.getString("idToken") == WorkerAccess.bearer())
        val store = prefs(ctx)
        val old = account(store)
        val device = old?.takeIf { it.uid == session.getString("uid") }?.device ?: UUID.randomUUID().toString()
        val record = JSONObject().put("device", device).put("session", sealed).put("endpoint", endpoint)
        store.edit().putString("account", SessionCipher.encrypt(record.toString())).putString("device", device)
            .apply { if (old?.device != device) remove("synced") }.commit()
        runCatching {
            FirebaseMessaging.getInstance().token.addOnSuccessListener(queue) { token ->
                runCatching {
                    if (store.getString("device", null) != device) return@addOnSuccessListener
                    if (encrypted(store, "token") != token)
                        store.edit().putString("token", SessionCipher.encrypt(token)).remove("synced").commit()
                    register(store, Account(session, device, endpoint), token)
                }
            }
        }
    }

    @Synchronized fun signedOut(ctx: Context) {
        val store = prefs(ctx)
        val old = account(store)
        val token = encrypted(store, "token")
        store.edit().remove("account").remove("device").remove("synced").commit()
        if (old != null && token != null) queue.execute {
            runCatching { post(old, token, false) }.onFailure {
                Thread.sleep(1500)
                runCatching { post(old, token, false) }
            }
        }
    }

    // One atomic claim shared by JS catalog refresh and push, including after process death.
    @Synchronized private fun claim(store: SharedPreferences, owner: Account, ids: List<String>): List<String> {
        if (store.getString("device", null) != owner.device) return emptyList()
        val history = TitleHistory(store.getString(owner.history, "").orEmpty())
        val added = history.record(ids)
        if (added.isNotEmpty()) store.edit().putString(owner.history, history.snapshot()).commit()
        return added
    }

    fun catalog(ctx: Context, ids: String): String {
        val store = prefs(ctx)
        val owner = account(store) ?: return ids
        return claim(store, owner, ids.split(',')).joinToString(",")
    }

    fun receive(ctx: Context, data: Map<String, String>) {
        val store = prefs(ctx)
        val owner = account(store) ?: return
        val batch = pushBatch(data, owner.device) ?: return
        val fresh = claim(store, owner, batch.ids)
        if (fresh.isEmpty()) return
        // Never repeat a preview which was already displayed by a foreground sync.
        val first = batch.titles.firstOrNull { it.id in fresh }
        if (first == null) {
            synchronized(this) {
                if (store.getString("device", null) == owner.device)
                    OnyxNotifications.publish(ctx, fresh.first(), "New on Onyx", "Open the latest additions", null, false)
            }
            return
        }
        val count = batch.count - (batch.ids.size - fresh.size)
        val title = if (count > 1) "$count new titles added" else first.title
        val subtitle = listOf(if (count > 1) first.title else if (first.series) "New series" else "New movie",
            first.year, first.quality).filter { it.isNotEmpty() }.joinToString(" • ")
        val end = SystemClock.elapsedRealtime() + 5000
        val art = runCatching { OnyxNotifications.pushArt(first, owner.bearer(), end) }.getOrNull()
        synchronized(this) {
            if (store.getString("device", null) == owner.device)
                OnyxNotifications.publish(ctx, first.id, title, subtitle, art, false)
        }
    }
}
