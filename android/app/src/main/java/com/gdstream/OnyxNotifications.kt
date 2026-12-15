package com.gdstream

import android.app.Activity
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.Build
import android.os.Bundle
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import okhttp3.OkHttpClient
import okhttp3.Request
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

/** Private activity target for immutable notification taps. The exported launcher
 * never interprets caller-supplied routing extras. Cold starts wait for JS login. */
class NotificationEntryActivity : Activity() {
    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        val route = NoticeRoute.parse(intent.action)
        if (state == null && route != null) {
            OnyxNotifications.pending.set(route)
            startActivity(Intent(this, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP))
        }
        finish()
    }
}

internal object OnyxNotifications {
    val pending = AtomicReference<NoticeRoute?>()
    const val FLAGS = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    const val RUBY = 0xFFE50934.toInt()
    private const val NEW = 8810
    const val DOWNLOAD = 8811

    fun register(ctx: Context) {
        if (Build.VERSION.SDK_INT < 26) return
        val manager = ctx.getSystemService(NotificationManager::class.java) ?: return
        obsoleteChannels.forEach { manager.deleteNotificationChannel(it) }
        manager.createNotificationChannels(NoticeChannel.values().map {
            val importance = if (it.high) NotificationManager.IMPORTANCE_HIGH else NotificationManager.IMPORTANCE_LOW
            NotificationChannel(it.id, it.label, importance).apply {
                lightColor = RUBY
                if (!it.high) {
                    setSound(null, null)
                    enableVibration(false)
                    setShowBadge(false)
                }
            }
        })
    }

    fun open(ctx: Context, kind: String, target: String = ""): PendingIntent {
        val intent = Intent(ctx, NotificationEntryActivity::class.java).setAction(NoticeRoute(kind, target).action)
        return PendingIntent.getActivity(ctx, 0, intent, FLAGS)
    }

    fun builder(ctx: Context, channel: NoticeChannel, silent: Boolean = !channel.high): NotificationCompat.Builder =
        NotificationCompat.Builder(ctx, channel.id).setSmallIcon(R.drawable.ic_update_status)
            .setColor(RUBY).setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setPriority(if (silent) NotificationCompat.PRIORITY_LOW else NotificationCompat.PRIORITY_HIGH)
            .apply {
                if (silent) setSilent(true).setOnlyAlertOnce(true).setShowWhen(false)
                else if (Build.VERSION.SDK_INT < 26) setDefaults(NotificationCompat.DEFAULT_SOUND)
            }

    private val artExecutor = Executors.newSingleThreadExecutor()
    private val client by lazy {
        val access = TmdbAccess(BuildConfig.TMDB_PROXY_HOST)
        OkHttpClient.Builder().addInterceptor(access).addNetworkInterceptor(access.redirectGuard)
            .followRedirects(false).followSslRedirects(false)
            .connectTimeout(3, TimeUnit.SECONDS).callTimeout(5, TimeUnit.SECONDS).build()
    }

    private fun artwork(name: String, transport: OkHttpClient = client, landscape: Boolean = false): Bitmap? {
        val leaf = noticeArtwork(name) ?: return null
        if (name.contains("://") && !name.startsWith("https://" + BuildConfig.TMDB_PROXY_HOST + "/t/p/") &&
            !name.startsWith("https://image.tmdb.org/t/p/")) return null
        val request = Request.Builder().url("https://" + BuildConfig.TMDB_PROXY_HOST + "/t/p/w500/" + leaf).build()
        return transport.newCall(request).execute().use { response ->
            if (!response.isSuccessful) return null
            val bytes = response.peekBody(2_097_153L).bytes()
            if (bytes.size > 2_097_152) return null
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
            if (bounds.outWidth !in 1..1024 || bounds.outHeight !in 1..1024) return null
            if (landscape && !isPushBackdrop(bounds.outWidth, bounds.outHeight)) return null
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
        }
    }

    // Never install a background credential into the global playback session.
    fun pushArt(title: PushTitle, bearer: String, deadline: Long): Pair<String, Bitmap?>? {
        val access = TmdbAccess(BuildConfig.TMDB_PROXY_HOST) { bearer }
        // Reuse one connection pool and one deadline across search, images and download.
        val http = OkHttpClient.Builder().addInterceptor(access).addNetworkInterceptor(access.redirectGuard)
            .followRedirects(false).followSslRedirects(false).build()
        fun transport(budget: Long): OkHttpClient {
            val remaining = deadline - android.os.SystemClock.elapsedRealtime()
            check(remaining > 0)
            return http.newBuilder().callTimeout(minOf(remaining, budget), TimeUnit.MILLISECONDS).build()
        }
        fun metadata(url: okhttp3.HttpUrl, budget: Long): org.json.JSONObject? {
            val request = Request.Builder().url(url).header("Authorization", bearer).build()
            return transport(budget).newCall(request).execute().use { response ->
                if (!response.isSuccessful) return null
                org.json.JSONObject(response.peekBody(1_048_576L).string())
            }
        }
        val host = BuildConfig.TMDB_PROXY_HOST
        val hit = metadata(title.searchUrl(host), 5000)?.optJSONArray("results")?.let { title.match(it) }
            ?: return null
        val path = runCatching {
            hit.imagesUrl(host, title.series)?.let { metadata(it, 1500) }
                ?.optJSONArray("backdrops")?.let { hit.notificationBackdrop(it) }
        }.getOrNull() ?: hit.backdrop
        val image = path?.let { runCatching { artwork(it, transport(5000), landscape = true) }.getOrNull() }
        return hit.year to image
    }

    fun loadPoster(image: String, ready: (Bitmap) -> Unit) {
        if (image.isBlank()) return
        artExecutor.execute { runCatching { artwork(image) }.getOrNull()?.let(ready) }
    }

    @Volatile private var generation = 0L
    fun clear(ctx: Context) {
        generation++
        PlayerNotice.main.post { PlayerNotice.stop() }
        pending.set(null)
        val manager = ctx.getSystemService(NotificationManager::class.java) ?: return
        manager.cancel(NEW)
        manager.activeNotifications.filter { it.id == DOWNLOAD }.forEach { manager.cancel(it.tag, it.id) }
    }

    fun title(ctx: Context, key: String, title: String, subtitle: String, poster: String, saved: Boolean,
              stillValid: () -> Boolean = { true }) {
        val manager = NotificationManagerCompat.from(ctx)
        if (!manager.areNotificationsEnabled() || !WorkerAccess.authenticated) return
        val epoch = generation
        artExecutor.execute {
            if (epoch != generation || !stillValid()) return@execute
            val image = runCatching { artwork(poster) }.getOrNull()
            if (epoch == generation && WorkerAccess.authenticated && stillValid()) runCatching {
                publish(ctx, key, title, subtitle, image, saved)
            }
        }
    }

    fun publish(ctx: Context, key: String, title: String, subtitle: String, image: Bitmap?, saved: Boolean) {
        val manager = NotificationManagerCompat.from(ctx)
        if (!manager.areNotificationsEnabled()) return
        val details = open(ctx, if (saved) "savedDetails" else "details", key)
        val play = open(ctx, if (saved) "savedPlay" else "play", key)
        val card = builder(ctx, if (saved) NoticeChannel.COMPLETE else NoticeChannel.TITLES)
            .setContentTitle(noticeText(title, "Onyx")).setContentText(noticeText(subtitle, "Open Onyx"))
            .setSubText(if (saved) "Download complete" else "New on Onyx")
            .setContentIntent(details).setAutoCancel(true)
            .addAction(android.R.drawable.ic_media_play, "Play Now", play)
            .addAction(R.drawable.ic_update_status, "Details", details)
        if (image != null) {
            card.setLargeIcon(image)
            if (!saved) card.setStyle(NotificationCompat.BigPictureStyle().bigPicture(image))
        }
        if (saved) manager.notify(key, DOWNLOAD, card.build()) else manager.notify(NEW, card.build())
    }
}
