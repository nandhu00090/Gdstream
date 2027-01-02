#include <jni.h>
#include <chrono>
#include <cstring>
#include <string>
#include "tinyasr.h"

// The caption worker owns both handles. Never hold a Java array across inference.
namespace {
double seconds() {
    return std::chrono::duration<double>(std::chrono::steady_clock::now().time_since_epoch()).count();
}

// Context comes from Kotlin as standard UTF-8, preserving supplementary characters.
std::string source(JNIEnv* env, jbyteArray bytes) {
    auto size = env->GetArrayLength(bytes);
    if (size <= 0 || size > 4096) return {};
    std::string text(size, '\0');
    env->GetByteArrayRegion(bytes, 0, size, reinterpret_cast<jbyte*>(&text[0]));
    return text;
}

// The C API returns borrowed UTF-8, not JNI modified UTF-8.
jbyteArray events(JNIEnv* env, const char* json) {
    if (!json || std::strcmp(json, "[]") == 0) return nullptr;
    auto size = static_cast<jsize>(std::strlen(json));
    auto bytes = env->NewByteArray(size);
    if (bytes) env->SetByteArrayRegion(bytes, 0, size, reinterpret_cast<const jbyte*>(json));
    return bytes;
}
}

extern "C" JNIEXPORT jint JNICALL Java_com_gdstream_TinyAsr_version(JNIEnv*, jobject) {
    return tinyasr_version();
}

extern "C" JNIEXPORT jlong JNICALL Java_com_gdstream_TinyAsr_load(
        JNIEnv* env, jobject, jstring pack, jstring vad) {
    auto path = env->GetStringUTFChars(pack, nullptr);
    if (!path) return 0;
    auto detector = env->GetStringUTFChars(vad, nullptr);
    auto models = detector ? tinyasr_load_file(path, detector, nullptr, 0) : nullptr;
    env->ReleaseStringUTFChars(pack, path);
    if (detector) env->ReleaseStringUTFChars(vad, detector);
    if (models) tinyasr_set_threads(models, 1);
    return reinterpret_cast<jlong>(models);
}

extern "C" JNIEXPORT jlong JNICALL Java_com_gdstream_TinyAsr_start(
        JNIEnv* env, jobject, jlong handle, jstring code,
        jbyteArray characters, jbyteArray actors, jbyteArray titles) {
    auto lang = env->GetStringUTFChars(code, nullptr);
    if (!lang) return 0;
    auto session = tinyasr_session_new(reinterpret_cast<tinyasr_models*>(handle), lang,
                                       seconds, 1, 1, nullptr, 0);
    env->ReleaseStringUTFChars(code, lang);
    if (session && characters) {
        // v11 prioritizes title > caption > description. It promotes the final
        // search to beam 2 only when a usable context graph was built.
        const auto roles = source(env, characters);
        const auto cast = source(env, actors);
        const auto names = source(env, titles);
        tinyasr_session_set_context(session, roles.c_str(), cast.c_str(), names.c_str(), 0.0f);
    }
    return reinterpret_cast<jlong>(session);
}

extern "C" JNIEXPORT jbyteArray JNICALL Java_com_gdstream_TinyAsr_push(
        JNIEnv* env, jobject, jlong handle, jfloatArray pcm, jint count) {
    float frame[640];
    if (count <= 0 || count > 640 || count > env->GetArrayLength(pcm)) return nullptr;
    env->GetFloatArrayRegion(pcm, 0, count, frame);
    return events(env, tinyasr_session_push(reinterpret_cast<tinyasr_session*>(handle), frame, count));
}

extern "C" JNIEXPORT jbyteArray JNICALL Java_com_gdstream_TinyAsr_finish(
        JNIEnv* env, jobject, jlong handle) {
    return events(env, tinyasr_session_finish(reinterpret_cast<tinyasr_session*>(handle)));
}

extern "C" JNIEXPORT void JNICALL Java_com_gdstream_TinyAsr_stop(JNIEnv*, jobject, jlong handle) {
    tinyasr_session_free(reinterpret_cast<tinyasr_session*>(handle));
}

extern "C" JNIEXPORT void JNICALL Java_com_gdstream_TinyAsr_free(JNIEnv*, jobject, jlong handle) {
    tinyasr_free(reinterpret_cast<tinyasr_models*>(handle));
}
