#include <napi.h>
#include <windows.h>
#include <iostream>

// Get the foreground window handle
Napi::Number GetForeground(const Napi::CallbackInfo& info) {
  HWND hwnd = GetForegroundWindow();
  std::cout << "[C++] GetForegroundWindow() returned HWND: " << (uint64_t)hwnd << std::endl;
  return Napi::Number::New(info.Env(), (uint64_t)hwnd);
}

// Helper function to release all modifier keys
void ReleaseAllModifiers() {
  std::cout << "[C++] Releasing all modifier keys..." << std::endl;
  
  INPUT inputs[6] = {};
  int inputCount = 0;
  
  // Release Left Ctrl
  inputs[inputCount].type = INPUT_KEYBOARD;
  inputs[inputCount].ki.wVk = VK_LCONTROL;
  inputs[inputCount].ki.dwFlags = KEYEVENTF_KEYUP;
  inputCount++;
  
  // Release Right Ctrl
  inputs[inputCount].type = INPUT_KEYBOARD;
  inputs[inputCount].ki.wVk = VK_RCONTROL;
  inputs[inputCount].ki.dwFlags = KEYEVENTF_KEYUP;
  inputCount++;
  
  // Release Left Shift
  inputs[inputCount].type = INPUT_KEYBOARD;
  inputs[inputCount].ki.wVk = VK_LSHIFT;
  inputs[inputCount].ki.dwFlags = KEYEVENTF_KEYUP;
  inputCount++;
  
  // Release Right Shift
  inputs[inputCount].type = INPUT_KEYBOARD;
  inputs[inputCount].ki.wVk = VK_RSHIFT;
  inputs[inputCount].ki.dwFlags = KEYEVENTF_KEYUP;
  inputCount++;
  
  // Release Left Alt
  inputs[inputCount].type = INPUT_KEYBOARD;
  inputs[inputCount].ki.wVk = VK_LMENU;
  inputs[inputCount].ki.dwFlags = KEYEVENTF_KEYUP;
  inputCount++;
  
  // Release Right Alt
  inputs[inputCount].type = INPUT_KEYBOARD;
  inputs[inputCount].ki.wVk = VK_RMENU;
  inputs[inputCount].ki.dwFlags = KEYEVENTF_KEYUP;
  inputCount++;
  
  UINT result = SendInput(inputCount, inputs, sizeof(INPUT));
  std::cout << "[C++] Released " << result << " modifier keys" << std::endl;
  
  // Give time for the releases to be processed
  Sleep(100);
}

// Helper function to send Ctrl+Key combination with proper timing
void SendCtrlKey(WORD vkKey, const char* keyName) {
  std::cout << "[C++] Sending Ctrl+" << keyName << " (VK code: " << vkKey << ")" << std::endl;
  
  // IMPORTANT: Release all modifier keys from the hotkey first!
  ReleaseAllModifiers();
  
  INPUT inputs[4] = {};

  // Press Ctrl
  inputs[0].type = INPUT_KEYBOARD;
  inputs[0].ki.wVk = VK_CONTROL;
  inputs[0].ki.dwFlags = 0;

  // Press key (C or V)
  inputs[1].type = INPUT_KEYBOARD;
  inputs[1].ki.wVk = vkKey;
  inputs[1].ki.dwFlags = 0;

  // Release key
  inputs[2].type = INPUT_KEYBOARD;
  inputs[2].ki.wVk = vkKey;
  inputs[2].ki.dwFlags = KEYEVENTF_KEYUP;

  // Release Ctrl
  inputs[3].type = INPUT_KEYBOARD;
  inputs[3].ki.wVk = VK_CONTROL;
  inputs[3].ki.dwFlags = KEYEVENTF_KEYUP;

  UINT result = SendInput(4, inputs, sizeof(INPUT));
  std::cout << "[C++] SendInput returned: " << result << " events sent" << std::endl;
  
  // Give time for the key events to be processed
  Sleep(50);
}

// Send Ctrl+C
void CtrlC(const Napi::CallbackInfo& info) {
  std::cout << "[C++] CtrlC() called" << std::endl;
  SendCtrlKey(0x43, "C");  // 0x43 is VK code for 'C'
}

// Send Ctrl+V
void CtrlV(const Napi::CallbackInfo& info) {
  std::cout << "[C++] CtrlV() called" << std::endl;
  SendCtrlKey(0x56, "V");  // 0x56 is VK code for 'V'
}

// Set foreground window with retry logic
Napi::Boolean SetForeground(const Napi::CallbackInfo& info) {
  Napi::Env env = info.Env();
  
  if (info.Length() < 1 || !info[0].IsNumber()) {
    Napi::TypeError::New(env, "Expected window handle as number").ThrowAsJavaScriptException();
    return Napi::Boolean::New(env, false);
  }
  
  uint64_t hwndValue = info[0].As<Napi::Number>().Int64Value();
  HWND hwnd = (HWND)hwndValue;
  
  std::cout << "[C++] SetForegroundWindow() called with HWND: " << hwndValue << std::endl;
  
  // Try to set foreground window multiple times if needed
  bool success = false;
  for (int i = 0; i < 3; i++) {
    BOOL result = SetForegroundWindow(hwnd);
    if (result || GetForegroundWindow() == hwnd) {
      success = true;
      std::cout << "[C++] Successfully set foreground window on attempt " << (i + 1) << std::endl;
      break;
    }
    Sleep(50);
  }
  
  if (!success) {
    std::cout << "[C++] WARNING: Failed to set foreground window after 3 attempts" << std::endl;
  }
  
  // Small delay to let window activation complete
  Sleep(100);
  
  return Napi::Boolean::New(env, success);
}

Napi::Object Init(Napi::Env env, Napi::Object exports) {
  std::cout << "[C++] Native addon initializing..." << std::endl;
  exports.Set("getForegroundWindow", Napi::Function::New(env, GetForeground));
  exports.Set("ctrlC", Napi::Function::New(env, CtrlC));
  exports.Set("ctrlV", Napi::Function::New(env, CtrlV));
  exports.Set("setForegroundWindow", Napi::Function::New(env, SetForeground));
  std::cout << "[C++] Native addon initialized successfully" << std::endl;
  return exports;
}

NODE_API_MODULE(win_automation, Init)
