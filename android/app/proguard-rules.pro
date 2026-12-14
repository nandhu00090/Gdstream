# React Native discovers exported methods and reads their annotations at runtime.
-keepattributes RuntimeVisibleAnnotations,RuntimeInvisibleAnnotations,AnnotationDefault,Signature,InnerClasses,EnclosingMethod
-keep class * extends com.facebook.react.bridge.ReactContextBaseJavaModule {
    @com.facebook.react.bridge.ReactMethod <methods>;
}

# libgdcore registers SecurityVaultModule.nSync and exports Java_com_gdstream_DvdProxy_*.
-keepclasseswithmembers,includedescriptorclasses class com.gdstream.** {
    native <methods>;
}

# dvd_transcode.cpp constructs these Kotlin objects and calls video() by its JNI descriptor.
-keep class com.gdstream.DvdSpu$Bitmap {
    <init>(long,long,int,int,int,int,int[],boolean);
}
-keep class com.gdstream.DvdSpu$Display {
    <init>(long,long,byte[]);
}
-keepclassmembers class com.gdstream.DvdTsMux {
    void video(long,byte[],boolean);
}

# The react-native-video patches look up these static hooks and the HDR field by name.
-keepclassmembers class com.gdstream.VideoPlayerModule {
    @androidx.annotation.Keep public static <methods>;
    public static java.lang.String preferredHdrMode;
}

# react-native-video resolves these app hooks across the library boundary by name.
-keep class com.gdstream.OnyxGainAudioProcessor { public static *** createSink(...); }
-keep class com.gdstream.OnyxTrackFields { public static void write(...); }

# Player libraries and native bridge entry points.
-keep class com.brentvatne.** { *; }
-keep class com.facebook.react.** { *; }
-keep class com.facebook.hermes.** { *; }
-keep class com.facebook.jni.** { *; }
-keep class androidx.media3.** { *; }
-keep class com.arthenica.ffmpegkit.** { *; }
-keep class org.wonday.orientation.** { *; }

# OkHttp loads publicsuffixes.gz relative to this class.
-keepnames class okhttp3.internal.publicsuffix.PublicSuffixDatabase

# ML Kit discovers the registrar classes from manifest metadata and calls their
# public no-argument constructors reflectively during component initialization.
-keep class com.google.mlkit.** implements com.google.firebase.components.ComponentRegistrar {
    public <init>();
}

-dontwarn javax.annotation.**
-dontwarn com.google.ads.interactivemedia.**
-dontwarn androidx.media3.**
-dontwarn okio.**

# Persisted WorkManager class names and React Native update entry points.
-keep class com.gdstream.AppUpdaterModule { @com.facebook.react.bridge.ReactMethod <methods>; }
-keep class com.gdstream.UpdateCheckWorker { public <init>(android.content.Context, androidx.work.WorkerParameters); }
-keep class com.gdstream.UpdateDownloadWorker { public <init>(android.content.Context, androidx.work.WorkerParameters); }

-keep class com.gdstream.OnyxMessagingService { *; }
