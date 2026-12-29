import java.io.File

buildscript {
    repositories {
        if (System.getenv("CI").isNullOrBlank()) {
            maven { url = uri("https://maven.aliyun.com/repository/google") }
            maven { url = uri("https://maven.aliyun.com/repository/central") }
        }
        google()
        mavenCentral()
    }
    dependencies {
        classpath("com.android.tools.build:gradle:9.3.1")
        classpath("org.jetbrains.kotlin:kotlin-gradle-plugin:2.3.20")
    }
}

allprojects {
    repositories {
        if (System.getenv("CI").isNullOrBlank()) {
            maven { url = uri("https://maven.aliyun.com/repository/google") }
            maven { url = uri("https://maven.aliyun.com/repository/central") }
        }
        google()
        mavenCentral()
    }
}

val sdkRootDir = System.getenv("ANDROID_HOME") ?: System.getenv("ANDROID_SDK_ROOT")
val hasLocalBuildTools361 = sdkRootDir != null && File(sdkRootDir, "build-tools/36.1.0").isDirectory

subprojects {
    afterEvaluate {
        if (hasLocalBuildTools361) {
            extensions.findByName("android")?.let { ext ->
                val cls = ext.javaClass
                runCatching {
                    cls.getMethod("setBuildToolsVersion", String::class.java).invoke(ext, "36.1.0")
                }
            }
        }
    }
}

tasks.register("clean").configure {
    delete("build")
}

