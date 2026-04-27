allprojects {
    repositories {
        google()
        mavenCentral()
    }
}

val newBuildDir: Directory = rootProject.layout.buildDirectory.dir("../../build").get()
rootProject.layout.buildDirectory.value(newBuildDir)

subprojects {
    val newSubprojectBuildDir: Directory = newBuildDir.dir(project.name)
    project.layout.buildDirectory.value(newSubprojectBuildDir)
}

subprojects {
    project.evaluationDependsOn(":app")
}

// Force JVM target 17 across all subprojects (Flutter plugins like
// receive_sharing_intent / mobile_scanner ship sources targeting old JVM versions).
// Without this we get "Inconsistent JVM-target compatibility" errors at compile time.
//
// We hook into the Android plugin extension reactively (no afterEvaluate so it can
// run before subprojects finish their own evaluation). Both Java and Kotlin tasks
// also get a belt-and-braces override.
// Only target library plugins (the Flutter plugins like receive_sharing_intent
// and mobile_scanner). The :app module already sets its own compileOptions in
// android/app/build.gradle.kts — touching it here causes "already finalized"
// errors because of evaluationDependsOn(":app") above.
subprojects {
    plugins.withId("com.android.library") {
        extensions.configure<com.android.build.api.dsl.LibraryExtension>("android") {
            compileOptions {
                sourceCompatibility = JavaVersion.VERSION_17
                targetCompatibility = JavaVersion.VERSION_17
            }
        }
    }
    tasks.withType<org.jetbrains.kotlin.gradle.tasks.KotlinCompile>().configureEach {
        compilerOptions {
            jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)
        }
    }
}

tasks.register<Delete>("clean") {
    delete(rootProject.layout.buildDirectory)
}
