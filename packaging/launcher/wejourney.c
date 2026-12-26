/*
 * WeJourney portable launcher (Windows x64).
 * Starts the bundled Node runtime and standalone local server. No install,
 * no npm, no system Python required. Closing this console stops the app.
 */
#ifndef UNICODE
#define UNICODE
#endif
#ifndef _UNICODE
#define _UNICODE
#endif
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <wchar.h>
#include <stdio.h>
#include <stdlib.h>

static void fail(const wchar_t *message) {
    MessageBoxW(NULL, message, L"WeJourney 启动失败", MB_OK | MB_ICONERROR);
    fwprintf(stderr, L"\n[X] %ls\n", message);
}

static void join_path(wchar_t *out, size_t count, const wchar_t *base, const wchar_t *leaf) {
    swprintf(out, count, L"%ls\\%ls", base, leaf);
}

static void append_arg(wchar_t *line, size_t count, const wchar_t *arg) {
    size_t used = wcslen(line);
    if (used + 4 >= count) return;
    line[used++] = L' ';
    line[used++] = L'"';
    for (const wchar_t *p = arg; *p && used + 3 < count; ++p) {
        if (*p == L'"' || *p == L'\\') {
            if (*p == L'"') line[used++] = L'\\';
        }
        line[used++] = *p;
    }
    line[used++] = L'"';
    line[used] = L'\0';
}

int wmain(int argc, wchar_t **argv) {
    SetConsoleOutputCP(CP_UTF8);
    SetConsoleCP(CP_UTF8);
    SetConsoleTitleW(L"WeJourney · 命运日记");

    wchar_t exePath[32768];
    DWORD length = GetModuleFileNameW(NULL, exePath, (DWORD)(sizeof(exePath) / sizeof(wchar_t)));
    if (length == 0 || length >= (DWORD)(sizeof(exePath) / sizeof(wchar_t))) {
        fail(L"无法确定启动程序所在目录。请把压缩包完整解压后再运行 WeJourney.exe。");
        return 1;
    }
    wchar_t *slash = wcsrchr(exePath, L'\\');
    if (slash) *slash = L'\0';

    wchar_t nodePath[32768], scriptPath[32768], pythonPath[32768], appDir[32768];
    join_path(nodePath, 32768, exePath, L"runtime\\node\\node.exe");
    join_path(scriptPath, 32768, exePath, L"app\\server\\standalone.mjs");
    join_path(pythonPath, 32768, exePath, L"runtime\\python\\python.exe");
    join_path(appDir, 32768, exePath, L"app");

    if (GetFileAttributesW(nodePath) == INVALID_FILE_ATTRIBUTES) {
        fail(L"找不到内置的 Node 运行时 runtime\\node\\node.exe。请先把整个压缩包解压到普通文件夹（不要直接在 ZIP 里运行）。");
        return 1;
    }
    if (GetFileAttributesW(scriptPath) == INVALID_FILE_ATTRIBUTES) {
        fail(L"找不到 app\\server\\standalone.mjs。压缩包可能不完整，请重新解压。");
        return 1;
    }

    if (GetFileAttributesW(pythonPath) != INVALID_FILE_ATTRIBUTES) {
        SetEnvironmentVariableW(L"WEJOURNEY_PYTHON", pythonPath);
    }
    SetEnvironmentVariableW(L"PYTHONUTF8", L"1");
    SetEnvironmentVariableW(L"PYTHONIOENCODING", L"utf-8");
    SetEnvironmentVariableW(L"PYTHONDONTWRITEBYTECODE", L"1");
    SetEnvironmentVariableW(L"WEJOURNEY_PACKAGED", L"1");

    wchar_t command[32768];
    swprintf(command, 32768, L"\"%ls\" --disable-warning=ExperimentalWarning \"%ls\"", nodePath, scriptPath);
    for (int i = 1; i < argc; ++i) append_arg(command, 32768, argv[i]);

    SetCurrentDirectoryW(appDir);

    STARTUPINFOW startup;
    PROCESS_INFORMATION process;
    ZeroMemory(&startup, sizeof(startup));
    ZeroMemory(&process, sizeof(process));
    startup.cb = sizeof(startup);

    if (!CreateProcessW(nodePath, command, NULL, NULL, TRUE, 0, NULL, appDir, &startup, &process)) {
        wchar_t message[1024];
        swprintf(message, 1024, L"无法启动内置服务（错误码 %lu）。请检查杀毒软件是否拦截了 runtime\\node\\node.exe。", GetLastError());
        fail(message);
        return 1;
    }

    // Closing the launcher/console also closes the bundled local server.
    HANDLE job = CreateJobObjectW(NULL, NULL);
    if (job) {
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits;
        ZeroMemory(&limits, sizeof(limits));
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        SetInformationJobObject(job, JobObjectExtendedLimitInformation, &limits, sizeof(limits));
        AssignProcessToJobObject(job, process.hProcess);
    }

    WaitForSingleObject(process.hProcess, INFINITE);
    DWORD exitCode = 0;
    GetExitCodeProcess(process.hProcess, &exitCode);
    CloseHandle(process.hThread);
    CloseHandle(process.hProcess);
    if (job) CloseHandle(job);
    return (int)exitCode;
}
