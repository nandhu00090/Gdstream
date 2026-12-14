package com.gdstream

import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.LifecycleEventListener
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.modules.core.DeviceEventManagerModule

// All commands go through the same HUD controller as touch, including ISO and
// dual-player external audio seeks. This session never owns a second player.
class PlaybackNotificationModule(private val ctx: ReactApplicationContext) : ReactContextBaseJavaModule(ctx), LifecycleEventListener {
    init { ctx.addLifecycleEventListener(this) }
    @Volatile private var suspended = false
    override fun onHostResume() { suspended = false }
    override fun onHostPause() {
        suspended = true
        PlayerNotice.main.post { PlayerNotice.stop() }
    }
    override fun onHostDestroy() = onHostPause()

    override fun getName() = "PlaybackNotification"

    @ReactMethod fun update(id: String, title: String, image: String, paused: Boolean, buffering: Boolean,
                            seconds: Double, duration: Double, speed: Double) {
        val app = ctx.applicationContext
        PlayerNotice.main.post {
            if (suspended || !ctx.hasActiveReactInstance() || !WorkerAccess.authenticated) return@post
            runCatching {
                val manager = app.getSystemService(NotificationManager::class.java) ?: return@post
                if (!manager.areNotificationsEnabled() || (Build.VERSION.SDK_INT >= 26 &&
                        manager.getNotificationChannel(NoticeChannel.PLAYBACK.id)?.importance == NotificationManager.IMPORTANCE_NONE)) {
                    PlayerNotice.stop()
                    return@post
                }
                val active = PlayerNotice.active?.takeIf { it.id == id } ?: run {
                    PlayerNotice.stop()
                    PlayerNotice(app, id) { command, position ->
                        if (ctx.hasActiveReactInstance()) {
                            val event = Arguments.createMap().apply {
                                putString("id", id)
                                putString("command", command)
                                putDouble("seconds", position / 1000.0)
                            }
                            ctx.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                                .emit("OnyxMediaControl", event)
                        }
                    }.also { PlayerNotice.active = it }
                }
                active.update(title, image, paused, buffering, seconds, duration, speed)
            }.onFailure { PlayerNotice.stop() }
        }
    }

    @ReactMethod fun close(id: String) {
        PlayerNotice.main.post { if (PlayerNotice.active?.id == id) PlayerNotice.stop() }
    }
    override fun invalidate() {
        ctx.removeLifecycleEventListener(this)
        onHostPause()
        super.invalidate()
    }
}

class PlaybackActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        PlayerNotice.active?.handle(intent.action ?: return)
    }
}

internal class PlayerNotice(private val app: Context, val id: String, private val emit: (String, Long) -> Unit) {
    companion object {
        val main = Handler(Looper.getMainLooper())
        var active: PlayerNotice? = null
        private const val ID = 8812
        fun stop() {
            val old = active ?: return
            active = null
            old.session.isActive = false
            old.session.release()
            runCatching { old.app.getSystemService(NotificationManager::class.java)?.cancel(ID) }
        }
    }

    private val prefix = "com.gdstream.player." + SystemClock.elapsedRealtimeNanos() + "."
    private val session = MediaSession(app, "Onyx")
    private var paused: Boolean? = null
    private var label = ""
    private var length = 0L
    private var poster = ""
    private var bitmap: android.graphics.Bitmap? = null

    init {
        session.setCallback(object : MediaSession.Callback() {
            override fun onPlay() = send("play")
            override fun onPause() = send("pause")
            override fun onFastForward() = send("forward")
            override fun onRewind() = send("back")
            override fun onSeekTo(pos: Long) = send("seek", pos)
        }, main)
    }

    private fun send(command: String, pos: Long = 0) {
        if (active === this && WorkerAccess.authenticated) emit(command, pos)
    }

    fun handle(action: String) {
        if (action.startsWith(prefix)) {
            val command = action.removePrefix(prefix)
            if (command in listOf("play", "pause", "forward", "back")) send(command)
        }
    }

    fun update(title: String, image: String, isPaused: Boolean, buffering: Boolean,
               position: Double, duration: Double, rate: Double) {
        val changed = paused != isPaused || length != (duration * 1000).toLong() || label != title
        paused = isPaused
        length = (duration * 1000).toLong()
        label = title
        if (image != poster) {
            poster = image
            bitmap = null
            OnyxNotifications.loadPoster(image) { art ->
                main.post {
                    if (active === this && poster == image && WorkerAccess.authenticated) {
                        bitmap = art
                        runCatching { render() }
                    }
                }
            }
        }
        val state = when {
            isPaused -> PlaybackState.STATE_PAUSED
            buffering -> PlaybackState.STATE_BUFFERING
            else -> PlaybackState.STATE_PLAYING
        }
        session.setPlaybackState(PlaybackState.Builder()
            .setActions(PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_PLAY_PAUSE or
                PlaybackState.ACTION_SEEK_TO or PlaybackState.ACTION_REWIND or PlaybackState.ACTION_FAST_FORWARD)
            .setState(state, (position * 1000).toLong(), if (isPaused || buffering) 0f else rate.toFloat()).build())
        if (changed) render()
    }

    @Suppress("DEPRECATION")
    private fun render() {
        val title = noticeText(label, "Onyx")
        val open = OnyxNotifications.open(app, "home")
        session.setSessionActivity(open)
        session.setMetadata(MediaMetadata.Builder().putString(MediaMetadata.METADATA_KEY_TITLE, title)
            .putLong(MediaMetadata.METADATA_KEY_DURATION, length).apply {
                bitmap?.let { putBitmap(MediaMetadata.METADATA_KEY_ART, it) }
            }.build())
        session.isActive = true
        fun action(name: String, text: String, icon: Int): Notification.Action {
            val intent = Intent(app, PlaybackActionReceiver::class.java).setAction(prefix + name)
            return Notification.Action.Builder(icon, text, PendingIntent.getBroadcast(app, 0, intent, OnyxNotifications.FLAGS)).build()
        }
        val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(app, NoticeChannel.PLAYBACK.id)
            else Notification.Builder(app).setPriority(Notification.PRIORITY_LOW)
        val card = builder.setContentTitle(title).setSmallIcon(R.drawable.ic_update_status)
            .setColor(OnyxNotifications.RUBY).setShowWhen(false).setOngoing(true).setOnlyAlertOnce(true)
            .setContentIntent(open).setVisibility(Notification.VISIBILITY_PRIVATE)
            .setStyle(Notification.MediaStyle().setMediaSession(session.sessionToken).setShowActionsInCompactView(0, 1, 2))
            .addAction(action("back", "Back 10 seconds", android.R.drawable.ic_media_rew))
            .addAction(if (paused == true) action("play", "Play", android.R.drawable.ic_media_play)
                else action("pause", "Pause", android.R.drawable.ic_media_pause))
            .addAction(action("forward", "Forward 10 seconds", android.R.drawable.ic_media_ff))
            .apply { bitmap?.let { setLargeIcon(it) } }.build()
        app.getSystemService(NotificationManager::class.java)?.notify(ID, card)
    }
}
