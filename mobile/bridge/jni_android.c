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

JNIEXPORT jstring JNICALL Java_com_github_terryzhang95_wifitest_NativeBridge_radioTarget(
    JNIEnv *env, jclass cls, jstring endpoint) {
    if (!endpoint) return NULL;
    const char *url = (*env)->GetStringUTFChars(env, endpoint, NULL);
    if (!url) return NULL;
    char *target = WiFiRadioTarget((char *)url);
    (*env)->ReleaseStringUTFChars(env, endpoint, url);
    if (!target) return NULL;
    jstring result = (*env)->NewStringUTF(env, target);
    WiFiFree(target);
    return result;
}

JNIEXPORT void JNICALL Java_com_github_terryzhang95_wifitest_NativeBridge_observeRadio(
    JNIEnv *env, jclass cls, jstring endpoint, jstring task, jint rssi, jint frequency, jint tx, jint rx) {
    if (!endpoint || !task) return;
    const char *url = (*env)->GetStringUTFChars(env, endpoint, NULL);
    if (!url) return;
    const char *target = (*env)->GetStringUTFChars(env, task, NULL);
    if (target) {
        WiFiRadio((char *)url, (char *)target, rssi, frequency, tx, rx);
        (*env)->ReleaseStringUTFChars(env, task, target);
    }
    (*env)->ReleaseStringUTFChars(env, endpoint, url);
}
