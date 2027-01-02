plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
}
// The address which the sign-in page suggests. Each owner of a Drive sets their own when
// building: -PdriveServer=drive.example.org. Without it people type it once.
val driveServer = providers.gradleProperty("driveServer").getOrElse("")
require(Regex("[A-Za-z0-9.:-]{0,255}").matches(driveServer)) { "driveServer is a host name" }

android {
    namespace = "com.goreecloud.drive"
    compileSdk { version = release(37) { minorApiLevel = 1 } }
    defaultConfig {
        applicationId = "com.goreecloud.drive"
        minSdk = 26
        targetSdk = 36
        versionCode = 10
        versionName = "0.7.0-dev"
        buildConfigField("String", "DEFAULT_SERVER", "\"$driveServer\"")
    }
    buildFeatures { compose = true; buildConfig = true }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}
dependencies {
    implementation("com.goreecloud.ui:android-expressive:0.0.0")
    // HttpURLConnection of Android cannot send the WebDAV methods.
    implementation("com.squareup.okhttp3:okhttp:5.5.1")
    implementation("androidx.core:core:1.19.0")
    implementation("androidx.lifecycle:lifecycle-viewmodel:2.11.0")
    implementation("androidx.activity:activity-compose:1.13.0")
    implementation("androidx.compose.ui:ui:1.13.0")
    implementation("androidx.compose.foundation:foundation:1.13.0")
    implementation("androidx.compose.material3:material3:1.5.0")
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20250517")
}
