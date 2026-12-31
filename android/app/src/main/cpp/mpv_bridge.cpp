#include <jni.h>
#include <string>
#include <vector>
#include "client.h"

// Extension exported by the pinned Vidzer build. Android VO and MediaCodec
// obtain their JNIEnv from FFmpeg's JavaVM registration.
extern "C" int mpv_lavc_set_java_vm(void *vm);
extern "C" JNIEXPORT jint JNICALL JNI_OnLoad(JavaVM *vm, void *) {
    return mpv_lavc_set_java_vm(vm) < 0 ? JNI_ERR : JNI_VERSION_1_6;
}

namespace {
struct Session {
    mpv_handle *player;
    jobject surface;
    uint64_t load_hook = 0;
};
Session *session(jlong id) { return reinterpret_cast<Session *>(id); }

std::string utf(JNIEnv *env, jstring value) {
    const char *chars = env->GetStringUTFChars(value, nullptr);
    if (!chars) return {};
    std::string result(chars);
    env->ReleaseStringUTFChars(value, chars);
    return result;
}
}

// All calls, including destruction, are serialized by the view's playback looper.
#define BRIDGE(method) Java_com_gdstream_MpvNative_##method
extern "C" JNIEXPORT jlong JNICALL BRIDGE(create)(JNIEnv *env, jobject, jobject surface) {
    auto *player = mpv_create();
    if (!player) return 0;
    auto *s = new Session{player, env->NewGlobalRef(surface)};
    int64_t wid = reinterpret_cast<intptr_t>(s->surface);
    if (!s->surface || mpv_set_option(player, "wid", MPV_FORMAT_INT64, &wid) < 0) {
        mpv_terminate_destroy(player);
        env->DeleteGlobalRef(s->surface);
        delete s;
        return 0;
    }
    return reinterpret_cast<jlong>(s);
}

extern "C" JNIEXPORT jint JNICALL BRIDGE(option)(JNIEnv *env, jobject, jlong id, jstring name, jstring value) {
    return mpv_set_option_string(session(id)->player, utf(env, name).c_str(), utf(env, value).c_str());
}

extern "C" JNIEXPORT jint JNICALL BRIDGE(initialize)(JNIEnv *, jobject, jlong id) {
    auto *player = session(id)->player;
    int result = mpv_initialize(player);
    if (result < 0) return result;
    // Observe selected IDs, so volume, delay and unrelated track metadata
    // changes do not trigger another statistics sample.
    for (const char *property : {"vid", "aid", "sid"})
        mpv_observe_property(player, 1, property, MPV_FORMAT_STRING);
    // on_loaded runs after track selection and before decoder creation.
    return mpv_hook_add(player, 2, "on_loaded", 0);
}

extern "C" JNIEXPORT jint JNICALL BRIDGE(continueLoad)(JNIEnv *, jobject, jlong id) {
    auto *s = session(id);
    return mpv_hook_continue(s->player, s->load_hook);
}

extern "C" JNIEXPORT jint JNICALL BRIDGE(set)(JNIEnv *env, jobject, jlong id, jstring name, jstring value) {
    return mpv_set_property_string(session(id)->player, utf(env, name).c_str(), utf(env, value).c_str());
}

extern "C" JNIEXPORT jbyteArray JNICALL BRIDGE(read)(JNIEnv *env, jobject, jlong id, jstring name) {
    char *text = mpv_get_property_string(session(id)->player, utf(env, name).c_str());
    if (!text) return nullptr;
    // libmpv returns standard UTF-8, including four-byte characters in track labels.
    auto length = static_cast<jsize>(std::char_traits<char>::length(text));
    auto bytes = env->NewByteArray(length);
    if (bytes) env->SetByteArrayRegion(bytes, 0, length, reinterpret_cast<jbyte *>(text));
    mpv_free(text);
    return bytes;
}

extern "C" JNIEXPORT jint JNICALL BRIDGE(command)(JNIEnv *env, jobject, jlong id, jobjectArray args) {
    std::vector<std::string> strings;
    for (jsize i = 0; i < env->GetArrayLength(args); ++i) {
        auto value = static_cast<jstring>(env->GetObjectArrayElement(args, i));
        strings.push_back(utf(env, value));
        env->DeleteLocalRef(value);
    }
    std::vector<const char *> argv;
    for (const auto &s : strings) argv.push_back(s.c_str());
    argv.push_back(nullptr);
    return mpv_command(session(id)->player, argv.data());
}

// mpv_error_string returns a fixed diagnostic, never the source or HTTP headers.
extern "C" JNIEXPORT jstring JNICALL BRIDGE(errorString)(JNIEnv *env, jobject, jint code) {
    return env->NewStringUTF(mpv_error_string(code));
}

extern "C" JNIEXPORT jint JNICALL BRIDGE(poll)(JNIEnv *, jobject, jlong id) {
    auto *player = session(id)->player;
    for (;;) {
        auto *event = mpv_wait_event(player, 0);
        switch (event->event_id) {
            case MPV_EVENT_NONE: return 0;
            case MPV_EVENT_HOOK:
                session(id)->load_hook = static_cast<mpv_event_hook *>(event->data)->id;
                return 7;
            case MPV_EVENT_FILE_LOADED: return 1;
            case MPV_EVENT_PLAYBACK_RESTART: return 2;
            case MPV_EVENT_PROPERTY_CHANGE:
                if (event->reply_userdata == 1) return 4;
                break;
            case MPV_EVENT_END_FILE: {
                auto *end = static_cast<mpv_event_end_file *>(event->data);
                if (end->reason == MPV_END_FILE_REASON_ERROR)
                    return end->error < 0 ? end->error : MPV_ERROR_GENERIC;
                if (end->reason == MPV_END_FILE_REASON_EOF) return 3;
                break;
            }
            case MPV_EVENT_SHUTDOWN: return 5;
            case MPV_EVENT_QUEUE_OVERFLOW: return 6;
            default: break;
        }
    }
}

extern "C" JNIEXPORT void JNICALL BRIDGE(destroy)(JNIEnv *env, jobject, jlong id) {
    auto *s = session(id);
    mpv_terminate_destroy(s->player);
    env->DeleteGlobalRef(s->surface);
    delete s;
}
