//! Plain C interface around the Firefox Translations engine, so the extension
//! needs no generated JavaScript glue.

use fxtranslate::engine::Engine;

/// Reserves `len` bytes that the caller fills before `load` or `translate`.
#[no_mangle]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    Box::into_raw(vec![0u8; len].into_boxed_slice()).cast()
}

/// Frees a buffer from `alloc` or a result of `translate`.
///
/// # Safety
/// `ptr` and `len` must come from the same `alloc` or `translate` call.
#[no_mangle]
pub unsafe extern "C" fn dealloc(ptr: *mut u8, len: usize) {
    drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, len)));
}

unsafe fn bytes<'a>(ptr: *const u8, len: usize) -> &'a [u8] {
    std::slice::from_raw_parts(ptr, len)
}

/// Builds a translator. Most models use one vocabulary for both languages; pass it twice.
/// The shortlist is optional (length 0) and only makes translation faster.
/// Returns null if the files don't fit together.
///
/// # Safety
/// Every pointer must reference a filled buffer of the given length.
#[no_mangle]
pub unsafe extern "C" fn load(
    model: *const u8,
    model_len: usize,
    src_vocab: *const u8,
    src_vocab_len: usize,
    trg_vocab: *const u8,
    trg_vocab_len: usize,
    shortlist: *const u8,
    shortlist_len: usize,
) -> *mut Engine {
    match Engine::from_bytes(
        bytes(model, model_len),
        bytes(src_vocab, src_vocab_len),
        bytes(trg_vocab, trg_vocab_len),
    ) {
        Ok(engine) if shortlist_len > 0 => Box::into_raw(Box::new(
            engine.with_shortlist_bytes(bytes(shortlist, shortlist_len)),
        )),
        Ok(engine) => Box::into_raw(Box::new(engine)),
        Err(_) => std::ptr::null_mut(),
    }
}

/// Frees a translator from `load`.
///
/// # Safety
/// `engine` must come from `load` and must not be used again.
#[no_mangle]
pub unsafe extern "C" fn unload(engine: *mut Engine) {
    drop(Box::from_raw(engine));
}

/// Translates one sentence. The result is UTF-8; its address is in the high and
/// its length in the low 32 bits.
///
/// # Safety
/// `engine` must come from `load`, and `text` must hold `text_len` bytes.
#[no_mangle]
pub unsafe extern "C" fn translate(engine: *const Engine, text: *const u8, text_len: usize) -> u64 {
    let source = String::from_utf8_lossy(bytes(text, text_len));
    let out = (*engine).translate(&source).into_bytes().into_boxed_slice();
    let len = out.len() as u64;
    let ptr = Box::into_raw(out).cast::<u8>() as usize as u64;
    (ptr << 32) | len
}
