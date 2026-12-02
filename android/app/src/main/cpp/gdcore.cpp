#include <jni.h>
#include <string.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>

namespace {

#include "vault_config.h"

// Kernel-level anti-ptrace (TracerPid), anti-Frida port (27042 / 0x69A2), and memory map scan
static bool isKernelTampered() {
    FILE* statusFp = fopen("/proc/self/status", "r");
    if (statusFp) {
        char line[256];
        while (fgets(line, sizeof(line), statusFp)) {
            if (strncmp(line, "TracerPid:", 10) == 0) {
                int pid = atoi(line + 10);
                if (pid != 0) {
                    fclose(statusFp);
                    return true;
                }
                break;
            }
        }
        fclose(statusFp);
    }

    FILE* tcpFp = fopen("/proc/net/tcp", "r");
    if (tcpFp) {
        char line[256];
        while (fgets(line, sizeof(line), tcpFp)) {
            if (strstr(line, ":69A2") || strstr(line, ":69a2")) {
                fclose(tcpFp);
                return true;
            }
        }
        fclose(tcpFp);
    }

    FILE* mapsFp = fopen("/proc/self/maps", "r");
    if (mapsFp) {
        char line[512];
        while (fgets(line, sizeof(line), mapsFp)) {
            if (strstr(line, "frida") || strstr(line, "gum-js-loop") || strstr(line, "xposed")) {
                fclose(mapsFp);
                return true;
            }
        }
        fclose(mapsFp);
    }

    return false;
}

static jstring nativeDspRead(JNIEnv* env, jobject /*thiz*/, jint slot, jint sigSeed) {
    if (isKernelTampered()) {
        return env->NewStringUTF("");
    }

    const uint8_t* src = nullptr;
    size_t len = 0;

    switch (slot) {
        case 1: src = V_A; len = sizeof(V_A); break;
        case 2: src = V_B; len = sizeof(V_B); break;
        case 3: src = V_C; len = sizeof(V_C); break;
        case 4: src = V_D; len = sizeof(V_D); break;
        case 5:
            if ((sigSeed & 0xFF) != 0x71) return env->NewStringUTF("");
            src = V_E; len = sizeof(V_E); break;
        default: return env->NewStringUTF("");
    }

    uint8_t dynamicDelta = static_cast<uint8_t>((sigSeed & 0xFF) ^ 0x71);
    char stackBuf[MAX_SLOT_BYTES + 1];

    for (size_t i = 0; i < len; ++i) {
        uint8_t k = K_MASK[i & 31] ^ dynamicDelta;
        uint8_t v = static_cast<uint8_t>((src[i] - (i * 7)) & 0xFF);
        stackBuf[i] = static_cast<char>(k ^ v);
    }
    stackBuf[len] = '\0';

    jstring result = env->NewStringUTF(stackBuf);

    volatile char* wipePtr = stackBuf;
    for (int i = 0; i < (int)sizeof(stackBuf); ++i) {
        wipePtr[i] = 0;
    }

    return result;
}

} // anonymous namespace

JNIEXPORT jint JNICALL JNI_OnLoad(JavaVM* vm, void* /*reserved*/) {
    JNIEnv* env = nullptr;
    if (vm->GetEnv(reinterpret_cast<void**>(&env), JNI_VERSION_1_6) != JNI_OK) {
        return JNI_ERR;
    }

    jclass cls = env->FindClass("com/gdstream/SecurityVaultModule");
    if (!cls) return JNI_ERR;

    static const JNINativeMethod methods[] = {
        { "nSync", "(II)Ljava/lang/String;", reinterpret_cast<void*>(nativeDspRead) }
    };

    if (env->RegisterNatives(cls, methods, 1) < 0) {
        return JNI_ERR;
    }

    return JNI_VERSION_1_6;
}
