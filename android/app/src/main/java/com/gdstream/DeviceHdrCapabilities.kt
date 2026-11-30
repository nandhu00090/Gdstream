package com.gdstream

import android.content.Context
import android.hardware.display.DisplayManager
import android.media.MediaCodecInfo
import android.media.MediaCodecInfo.CodecProfileLevel as Profile
import android.media.MediaCodecList
import android.os.Build
import android.view.Display
import android.view.Display.HdrCapabilities as Hdr
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactApplicationContext

internal data class DeviceHdrCapabilities(
    val displayTypes: Set<Int>, val decoders: Map<String, Set<Int>>,
    val reportedDisplayTypes: Set<Int> = displayTypes
) {
    private fun supports(type: Int) = type in displayTypes && decoders.values.any { type in it }
    val dv = supports(Hdr.HDR_TYPE_DOLBY_VISION)
    // HyperOS may advertise only DV, or omit the HDR10 profile on a vendor HEVC decoder.
    val hdr10 = dv || supports(Hdr.HDR_TYPE_HDR10) || Hdr.HDR_TYPE_DOLBY_VISION in displayTypes &&
        decoders.any { (name, types) -> name.lowercase() in vendorHevc && Hdr.HDR_TYPE_HDR10 in types }
    val hdr10Plus = supports(Hdr.HDR_TYPE_HDR10_PLUS)
    val hlg = supports(Hdr.HDR_TYPE_HLG)

    fun toMap() = Arguments.createMap().apply {
        putString("manufacturer", Build.MANUFACTURER)
        putString("model", Build.MODEL)
        putInt("sdkInt", Build.VERSION.SDK_INT)
        putString("androidVersion", Build.VERSION.RELEASE)
        putBoolean("dv", dv)
        putBoolean("hdr10", hdr10)
        putBoolean("hdr10Plus", hdr10Plus)
        putBoolean("hlg", hlg)
        putArray("displayHdrTypes", Arguments.createArray().apply { reportedDisplayTypes.forEach(::pushInt) })
        putArray("hardwareDecoders", Arguments.createArray().apply { decoders.keys.forEach(::pushString) })
    }

    companion object {
        private val vendorHevc = setOf("c2.qti.hevc.decoder", "c2.exynos.hevc.decoder",
            "c2.mtk.hevc.decoder", "omx.qcom.video.decoder.hevc")
        @Suppress("DEPRECATION")
        fun probe(context: ReactApplicationContext): DeviceHdrCapabilities {
            val (reportedTypes, panel) = runCatching {
                val activity = context.currentActivity
                val display = runCatching {
                    if (Build.VERSION.SDK_INT >= 30) activity?.display else activity?.windowManager?.defaultDisplay
                }.getOrNull()
                    ?: context.getSystemService(DisplayManager::class.java)?.getDisplay(Display.DEFAULT_DISPLAY)
                if (Build.VERSION.SDK_INT < 24 || display == null) emptySet<Int>() to emptySet() else {
                    val panelTypes = display.hdrCapabilities?.supportedHdrTypes?.toSet().orEmpty()
                    panelTypes to if (Build.VERSION.SDK_INT >= 34) panelTypes.intersect(display.mode.supportedHdrTypes.toSet()) else panelTypes
                }
            }.getOrDefault(emptySet<Int>() to emptySet())
            val decoders = linkedMapOf<String, Set<Int>>()
            for (info in runCatching { MediaCodecList(MediaCodecList.REGULAR_CODECS).codecInfos }.getOrDefault(emptyArray())) {
                if (info.isEncoder || !hardware(info)) continue
                val types = mutableSetOf<Int>()
                for (mime in info.supportedTypes) {
                    when (mime.lowercase()) {
                        "video/dolby-vision" -> types.add(Hdr.HDR_TYPE_DOLBY_VISION)
                        "video/hevc", "video/av01" -> {
                            val profiles = runCatching { info.getCapabilitiesForType(mime).profileLevels.map { it.profile } }
                                .getOrDefault(emptyList())
                            if (mime.equals("video/hevc", true)) {
                                if (profiles.any { it == Profile.HEVCProfileMain10 || it == Profile.HEVCProfileMain10HDR10 || it == Profile.HEVCProfileMain10HDR10Plus }) {
                                    types.add(Hdr.HDR_TYPE_HDR10)
                                    types.add(Hdr.HDR_TYPE_HLG)
                                }
                                if (info.name.lowercase() in vendorHevc) types.add(Hdr.HDR_TYPE_HDR10)
                                if (Profile.HEVCProfileMain10HDR10Plus in profiles) types.add(Hdr.HDR_TYPE_HDR10_PLUS)
                            } else {
                                if (profiles.any { it == Profile.AV1ProfileMain10HDR10 || it == Profile.AV1ProfileMain10HDR10Plus }) types.add(Hdr.HDR_TYPE_HDR10)
                                if (Profile.AV1ProfileMain10HDR10Plus in profiles) types.add(Hdr.HDR_TYPE_HDR10_PLUS)
                            }
                        }
                    }
                }
                if (info.supportedTypes.any { it.startsWith("video/", ignoreCase = true) }) decoders[info.name] = types
            }
            return DeviceHdrCapabilities(panel, decoders, reportedTypes).also {
                DebugLogger.log("DEVICE_HDR_CAPS", "dv=${it.dv} hdr10=${it.hdr10} hdr10Plus=${it.hdr10Plus} hlg=${it.hlg} displayTypes=$reportedTypes activeTypes=$panel decoders=${decoders.keys} manufacturer=${Build.MANUFACTURER} model=${Build.MODEL} sdkInt=${Build.VERSION.SDK_INT}")
            }
        }

        private fun hardware(info: MediaCodecInfo): Boolean {
            val name = info.name.lowercase()
            if (name.startsWith("omx.google.") || name.startsWith("c2.android.") || name.startsWith("c2.google.")) return false
            return if (Build.VERSION.SDK_INT >= 29) info.isHardwareAccelerated && !info.isSoftwareOnly
            else (name.startsWith("omx.") || name.startsWith("c2.")) && !name.startsWith("omx.ffmpeg.") &&
                !name.contains(".sw.") && !name.contains(".sw_")
        }
    }
}
