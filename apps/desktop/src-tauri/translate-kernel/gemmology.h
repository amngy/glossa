// fxtranslate's fast kernel (src/gemmology_shim.cpp in that crate) includes this in place of its own copy of
// gemmology, because .cargo/config.toml says so. Windows has no std::aligned_alloc, and what replaces it needs
// its own way to free. The kernel uses the two only after this include, and nothing else does.
#pragma once

// Found from the folder of xsimd, which the build also searches.
#include "../../gemmology/gemmology.h"

#ifdef _WIN32
#include <atomic>
#include <cstdlib>
#include <cstring>
#include <malloc.h>

namespace std {
inline void *glossa_aligned_alloc(size_t alignment, size_t bytes) { return _aligned_malloc(bytes, alignment); }
inline void glossa_aligned_free(void *memory) { _aligned_free(memory); }
}  // namespace std

#define aligned_alloc(alignment, bytes) glossa_aligned_alloc(alignment, bytes)
#define free(memory) glossa_aligned_free(memory)
#endif
