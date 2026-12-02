package com.gdstream

import androidx.media3.common.C
import androidx.media3.common.Format
import com.facebook.react.bridge.WritableMap

object OnyxTrackFields {
    @JvmStatic fun write(source: Format, fields: WritableMap) {
        val code = source.language.orEmpty()
        val name = bluRayLanguage(code)
        val base = code.substringBefore('-').substringBefore('_')
        if (name != "Unknown" && !name.equals(base, true)) fields.putString("displayLanguage", name)
        if (source.channelCount > 0) fields.putInt("channelCount", source.channelCount)
        if (!source.codecs.isNullOrBlank()) fields.putString("codecs", source.codecs)
        fields.putBoolean("isDefault", source.selectionFlags and C.SELECTION_FLAG_DEFAULT != 0)
        fields.putBoolean("forced", source.selectionFlags and C.SELECTION_FLAG_FORCED != 0)
    }
}
