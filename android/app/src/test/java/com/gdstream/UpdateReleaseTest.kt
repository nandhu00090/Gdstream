package com.gdstream

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class UpdateReleaseTest {
    private val tag = "v1.10"
    private fun asset(name: String) = JSONObject().put("name", name).put("size", 1234).put("state", "uploaded")
        .put("digest", "sha256:" + "ab".repeat(32))
        .put("browser_download_url", "https://github.com/nandhu00090/onyx-releases/releases/download/$tag/$name")
    private fun release(vararg assets: JSONObject) = JSONObject().put("tag_name", tag)
        .put("body", "- Better seeking").put("assets", JSONArray(assets.toList()))

    @Test fun checksThePublicChannelAnonymously() {
        val request = UpdateRepo.latestRequest()
        assertEquals("https://api.github.com/repos/nandhu00090/onyx-releases/releases/latest", request.url.toString())
        assertNull(request.header("Authorization"))
    }

    @Test fun versionsAreOrderedByNumericComponents() {
        listOf("v1.0", "1.5", "1.10", "v2.0").zipWithNext().forEach { (a, b) ->
            assertTrue(UpdateVersions.compare(a, b) < 0)
        }
        assertEquals(0, UpdateVersions.compare("v1.0.0", "1.0"))
    }
    @Test fun selectsOfficialAssetAndRestoresTheSameReleaseOffline() {
        val result = UpdateRelease.parse(release(asset("mapping.txt"), asset("GDStream.apk")))!!
        assertEquals("1.10", result.version)
        assertEquals(1234L, result.size)
        assertEquals(result, UpdateRelease.restore(result.json().toString()))
        val oldChannel = result.url.replace("/onyx-releases/", "/Gdstream/")
        assertNull(UpdateRelease.restore(result.json().put("url", oldChannel).toString()))
    }
    @Test fun rejectsWrongOriginDigestAndPreviewOrLegacyBuilds() {
        assertThrows(java.io.IOException::class.java) { UpdateRelease.parse(release(asset("GDStream.apk").put("digest", ""))) }
        assertThrows(java.io.IOException::class.java) {
            UpdateRelease.parse(release(asset("GDStream.apk").put("browser_download_url", "https://elsewhere.example/GDStream.apk")))
        }
        assertNull(UpdateRelease.parse(release().put("prerelease", true)))
        assertNull(UpdateRelease.parse(release().put("name", "GDStream $tag (Latest Build)")))
    }
}
