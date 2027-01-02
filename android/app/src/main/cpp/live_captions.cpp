#include <jni.h>
#include <chrono>
#include <cstring>
#include "tinyasr.h"

namespace {
double seconds() {
    return std::chrono::duration<double>(std::chrono::steady_clock::now().time_since_epoch()).count();
}

// Kotlin supplies complete UTF-8 terms. Also cap direct JNI callers at a
// complete term or, for a single oversized term, a code point boundary.
constexpr jsize limit = 4096;
struct Source {
    char text[limit + 1]{};
    bool read(JNIEnv* env, jbyteArray bytes) {
        if (!bytes) return true;
        const auto size = env->GetArrayLength(bytes);
        if (env->ExceptionCheck()) return false;
        const auto n = size > limit ? limit + 1 : size;
        if (n) env->GetByteArrayRegion(bytes, 0, n, reinterpret_cast<jbyte*>(text));
        if (env->ExceptionCheck()) return false;
        if (size > limit) {
            int cut = limit;
            while (cut && (text[cut] & 0xc0) == 0x80) --cut;
            text[cut] = 0;
            char* last = std::strrchr(text, '\n');
            if (!last) last = std::strrchr(text, '/');
            if (last && last != text) *last = 0;
        }
        return true;
    }
};

// A null FFI return means failure. Only an empty JSON array means silence.
jbyteArray events(JNIEnv* env, const char* json) {
    if (env->ExceptionCheck()) return nullptr;
    if (!json) {
        auto type = env->FindClass("java/lang/IllegalStateException");
        if (type && !env->ExceptionCheck()) env->ThrowNew(type, "TinyASR inference failed");
        return nullptr;
    }
    if (std::strcmp(json, "[]") == 0) return nullptr;
    const auto size = static_cast<jsize>(std::strlen(json));
    auto bytes = env->NewByteArray(size);
    if (!bytes || env->ExceptionCheck()) return nullptr;
    env->SetByteArrayRegion(bytes, 0, size, reinterpret_cast<const jbyte*>(json));
    return env->ExceptionCheck() ? nullptr : bytes;
}
}

extern "C" JNIEXPORT jint JNICALL Java_com_gdstream_TinyAsr_version(JNIEnv* env, jobject) {
    return env->ExceptionCheck() ? 0 : tinyasr_version();
}

extern "C" JNIEXPORT jlong JNICALL Java_com_gdstream_TinyAsr_load(
        JNIEnv* env, jobject, jstring pack, jstring vad) {
    if (!pack || !vad || env->ExceptionCheck()) return 0;
    auto path = env->GetStringUTFChars(pack, nullptr);
    if (!path || env->ExceptionCheck()) return 0;
    auto detector = env->GetStringUTFChars(vad, nullptr);
    auto models = detector && !env->ExceptionCheck() ? tinyasr_load_file(path, detector, nullptr, 0) : nullptr;
    env->ReleaseStringUTFChars(pack, path);
    if (detector) env->ReleaseStringUTFChars(vad, detector);
    if (models) tinyasr_set_threads(models, 1);
    return reinterpret_cast<jlong>(models);
}

extern "C" JNIEXPORT jlong JNICALL Java_com_gdstream_TinyAsr_start(
        JNIEnv* env, jobject, jlong handle, jstring code,
        jbyteArray characters, jbyteArray actors, jbyteArray titles) {
    if (!handle || !code || env->ExceptionCheck()) return 0;
    Source roles, cast, names;
    if (!roles.read(env, characters) || !cast.read(env, actors) || !names.read(env, titles)) return 0;
    auto lang = env->GetStringUTFChars(code, nullptr);
    if (!lang || env->ExceptionCheck()) return 0;
    auto session = tinyasr_session_new(reinterpret_cast<tinyasr_models*>(handle), lang,
                                       seconds, 1, 1, nullptr, 0);
    env->ReleaseStringUTFChars(code, lang);
    if (session && (roles.text[0] || cast.text[0] || names.text[0])) {
        tinyasr_session_set_context(session, roles.text, cast.text, names.text, 0.0f);
    }
    return reinterpret_cast<jlong>(session);
}

extern "C" JNIEXPORT jboolean JNICALL Java_com_gdstream_TinyAsr_reset(
        JNIEnv* env, jobject, jlong handle) {
    return handle && !env->ExceptionCheck() && tinyasr_session_reset(reinterpret_cast<tinyasr_session*>(handle));
}

extern "C" JNIEXPORT jbyteArray JNICALL Java_com_gdstream_TinyAsr_push(
        JNIEnv* env, jobject, jlong handle, jfloatArray pcm, jint count) {
    if (!handle || !pcm || count <= 0 || count > 640 || env->ExceptionCheck()) return nullptr;
    if (count > env->GetArrayLength(pcm) || env->ExceptionCheck()) return nullptr;
    float frame[640];
    env->GetFloatArrayRegion(pcm, 0, count, frame);
    if (env->ExceptionCheck()) return nullptr;
    return events(env, tinyasr_session_push(reinterpret_cast<tinyasr_session*>(handle), frame, count));
}

extern "C" JNIEXPORT jbyteArray JNICALL Java_com_gdstream_TinyAsr_finish(
        JNIEnv* env, jobject, jlong handle) {
    if (!handle || env->ExceptionCheck()) return nullptr;
    return events(env, tinyasr_session_finish(reinterpret_cast<tinyasr_session*>(handle)));
}

extern "C" JNIEXPORT void JNICALL Java_com_gdstream_TinyAsr_stop(JNIEnv* env, jobject, jlong handle) {
    if (handle && !env->ExceptionCheck()) tinyasr_session_free(reinterpret_cast<tinyasr_session*>(handle));
}

extern "C" JNIEXPORT void JNICALL Java_com_gdstream_TinyAsr_free(JNIEnv* env, jobject, jlong handle) {
    if (handle && !env->ExceptionCheck()) tinyasr_free(reinterpret_cast<tinyasr_models*>(handle));
}

extern "C" JNIEXPORT jlong JNICALL Java_com_gdstream_TinyAsr_lastVoice(
        JNIEnv* env, jobject, jlong handle) {
    if (!handle || env->ExceptionCheck()) return 0;
    return tinyasr_session_last_voice(reinterpret_cast<const tinyasr_session*>(handle));
}
