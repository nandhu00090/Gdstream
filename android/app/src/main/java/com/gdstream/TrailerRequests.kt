package com.gdstream

import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.modules.core.DeviceEventManagerModule
import org.json.JSONObject
import java.util.UUID

/** Each dialog owns its request until a language switch or dismissal. UI-thread only. */
internal class TrailerRequests(private val context: ReactApplicationContext) {
    private val callbacks = mutableMapOf<String, (JSONObject?) -> Unit>()
    private val awaitingBridge = mutableSetOf<String>()
    fun acknowledge(id: String) { awaitingBridge.remove(id) }
    fun awaiting(id: String?) = id in awaitingBridge
    private val events get() = context.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
    fun start(title: String, year: String, language: String, ids: List<String>, excluded: Set<String>, quality: String,
              receive: (JSONObject?) -> Unit): String {
        val id = UUID.randomUUID().toString()
        callbacks[id] = receive
        awaitingBridge.add(id)
        events.emit("OnyxTrailerRequest", Arguments.createMap().apply {
            putString("id", id)
            putString("title", title)
            putString("year", year)
            putString("language", language)
            putString("quality", quality)
            putArray("excluded", Arguments.fromList(excluded.toList()))
            putArray("ids", Arguments.fromList(ids))
        })
        return id
    }

    fun cancel(id: String?) {
        awaitingBridge.remove(id)
        if (callbacks.remove(id) != null) events.emit("OnyxTrailerRequest", Arguments.createMap().apply {
            putString("id", id); putBoolean("cancel", true)
        })
    }

    fun complete(id: String, json: String) {
        awaitingBridge.remove(id)
        callbacks.remove(id)?.invoke(runCatching { JSONObject(json) }.getOrNull())
    }
}
