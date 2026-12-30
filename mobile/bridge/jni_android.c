//go:build libiperf && cgo

#include <jni.h>
#include "_cgo_export.h"

JNIEXPORT jstring JNICALL Java_com_github_terryzhang95_wifitest_NativeBridge_start(
    JNIEnv *env, jclass cls, jstring directory, jstring networks) {
    if (!directory || !networks) return NULL;
    const char *dir = (*env)->GetStringUTFChars(env, directory, NULL);
    if (!dir) return NULL;
    const char *cidrs = (*env)->GetStringUTFChars(env, networks, NULL);
    if (!cidrs) {
        (*env)->ReleaseStringUTFChars(env, directory, dir);
        return NULL;
    }
    char *url = WiFiStart((char *)dir, (char *)cidrs);
    (*env)->ReleaseStringUTFChars(env, networks, cidrs);
    (*env)->ReleaseStringUTFChars(env, directory, dir);
    jstring result = (*env)->NewStringUTF(env, url);
    WiFiFree(url);
    return result;
}

JNIEXPORT void JNICALL Java_com_github_terryzhang95_wifitest_NativeBridge_stop(JNIEnv *env, jclass cls) {
    WiFiStop();
}

JNIEXPORT void JNICALL Java_com_github_terryzhang95_wifitest_NativeBridge_cancel(JNIEnv *env, jclass cls) {
    WiFiCancel();
}
