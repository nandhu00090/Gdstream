# Only libmpv is needed. The upstream media_kit Flutter helper is intentionally omitted.
if(ANDROID_ABI STREQUAL "arm64-v8a")
    set(mpv_hash 621efff8faf006b666ae1810027831f67182e1994a6b56bb60c3981bc86d0887)
elseif(ANDROID_ABI STREQUAL "armeabi-v7a")
    set(mpv_hash 263c55549b79fecc9d1993275e36baca4d6cd228444767a52fa580f4f580e4cb)
else()
    message(FATAL_ERROR "No verified libmpv for ${ANDROID_ABI}")
endif()
set(mpv_dir "${CMAKE_CURRENT_BINARY_DIR}/vidzer.3")
file(MAKE_DIRECTORY "${mpv_dir}")
file(DOWNLOAD
    "https://github.com/vidzer-app/libmpv-android-video-build/releases/download/v1.1.11-vidzer.3/full-${ANDROID_ABI}.jar"
    "${mpv_dir}/full.jar" EXPECTED_HASH SHA256=${mpv_hash} TLS_VERIFY ON)
set(mpv_entry "lib/${ANDROID_ABI}/libmpv.so")
file(ARCHIVE_EXTRACT INPUT "${mpv_dir}/full.jar" DESTINATION "${mpv_dir}" PATTERNS "${mpv_entry}")
file(DOWNLOAD
    "https://raw.githubusercontent.com/mpv-player/mpv/35efcf53d59470b3941e61a50c8a3133035a093d/include/mpv/client.h"
    "${mpv_dir}/client.h" EXPECTED_HASH SHA256=ba4e134b75ad48ccda90c56292b04a5222b815795682bfb946300ab6edbbb12a TLS_VERIFY ON)
add_library(mpv SHARED IMPORTED)
set_target_properties(mpv PROPERTIES IMPORTED_LOCATION "${mpv_dir}/${mpv_entry}")
add_library(onyxmpv SHARED mpv_bridge.cpp)
target_compile_features(onyxmpv PRIVATE cxx_std_17)
target_include_directories(onyxmpv PRIVATE "${mpv_dir}")
target_link_options(onyxmpv PRIVATE "-Wl,-z,max-page-size=16384")
target_link_libraries(onyxmpv PRIVATE mpv)
