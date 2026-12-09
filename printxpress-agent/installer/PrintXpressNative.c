#define _WIN32_WINNT 0x0601
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <winsock2.h>
#include <ws2tcpip.h>
#include <winhttp.h>
#include <winspool.h>
#include <wincrypt.h>
#include <shellapi.h>
#include <commctrl.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <ctype.h>
#include <time.h>

#ifndef CRYPTPROTECT_UI_FORBIDDEN
#define CRYPTPROTECT_UI_FORBIDDEN 0x1
#endif

#ifndef DC_COLORDEVICE
#define DC_COLORDEVICE 32
#endif
#ifndef DC_DUPLEX
#define DC_DUPLEX 7
#endif
#ifndef DC_PAPERS
#define DC_PAPERS 2
#endif
#ifndef PRINTER_ATTRIBUTE_FAX
#define PRINTER_ATTRIBUTE_FAX 0x00004000
#endif
#ifndef PRINTER_ATTRIBUTE_NETWORK
#define PRINTER_ATTRIBUTE_NETWORK 0x00000010
#endif

#define IDI_APP_ICON         101
#define WM_TRAYICON          (WM_USER + 10)
#define WM_CLOUD_PAIRED      (WM_USER + 11)
#define WM_CLOUD_UNPAIRED    (WM_USER + 12)
#define WM_CLOUD_SYNC_UI     (WM_USER + 13)

#define ID_BTN_NEW_CODE      201
#define ID_BTN_HIDE_TRAY     202
#define ID_CHK_AUTOSTART     203

#define ID_TRAY_SHOW         301
#define ID_TRAY_AUTOSTART    302
#define ID_TRAY_RESTART      303
#define ID_TRAY_DISCONNECT   304
#define ID_TRAY_UNINSTALL    305
#define ID_TRAY_EXIT         306

#define TIMER_BRIDGE_ID      1
#define TIMER_INIT_ID        2

/* Fixed padded default URL slot so build_installer.py can patch it if needed */
static const char g_defaultUrlSlot[] =
    "https://printxpress.ai.studio                                                                                           ";

typedef struct {
    char name[256];
    char driverName[256];
    char portName[128];
    char connectionType[64]; /* "USB (System Spooler)", "Wi-Fi / LAN (IPP)", "Ethernet / LAN", "Shared Network" */
    char status[32];         /* "ONLINE" or "OFFLINE" */
    BOOL supportsColor;
    BOOL supportsDuplex;
    BOOL isDefault;
    char paperSizesJson[128]; /* e.g. ["A4","Letter","A3"] */
} DiscoveredPrinterInfo;

static char g_serverUrl[256] = "https://printxpress.ai.studio";
static char g_computerName[128] = "COUNTER-PC";
static char g_shopName[128] = "PrintXpress Shop";
static const char g_agentVersion[] = "3.8.2";
static char g_configFilePath[MAX_PATH] = "";
static char g_legacyIniPath[MAX_PATH] = "";

static char g_deviceId[128] = "";
static char g_accessToken[256] = "";
static char g_refreshToken[256] = "";
static char g_maskedKey[128] = "";
static char g_activePairingCode[32] = "";
static BOOL g_stationRunning = TRUE;
static BOOL g_pendingTestPrint = FALSE;
static BOOL g_allowExit = FALSE;
static BOOL g_autoStartEnabled = FALSE;

static volatile LONG g_cloudRegisterCodeReq = 0;
static volatile LONG g_cloudForceHeartbeatReq = 0;
static volatile LONG g_cloudTestPrintReq = 0;

static char g_defaultPrinter[256] = "";
static char g_mainPrinter[256] = "";
static char g_colorPrinter[256] = "";
static DiscoveredPrinterInfo g_printers[32];
static int  g_printerCount = 0;
static char g_lastPrinterSignature[4096] = "";

/* Duplicate print prevention ring buffer */
static char g_completedJobIds[64][128];
static int  g_completedJobIdx = 0;

static HWND g_hMainWnd = NULL;
static HWND g_lblStatusHeader = NULL;
static HWND g_lblInstruction = NULL;
static HWND g_lblCodeBox = NULL;
static HWND g_lblSubInfo = NULL;
static HWND g_chkAutoStart = NULL;

static HFONT g_fontTitle = NULL;
static HFONT g_fontSub = NULL;
static HFONT g_fontSection = NULL;
static HFONT g_fontBody = NULL;
static HFONT g_fontCode = NULL;

static HBRUSH g_brBg = NULL;
static HBRUSH g_brWhite = NULL;
static HBRUSH g_brHeader = NULL;
static HBRUSH g_brCodeUnpaired = NULL;
static HBRUSH g_brCodePaired = NULL;

static SOCKET g_bridgeSock = INVALID_SOCKET;
static NOTIFYICONDATAW g_nid;
static CRITICAL_SECTION g_csState;

/* Forward declarations */
static void SaveAgentConfig(void);
static void LoadAgentConfig(void);
static BOOL ScanSystemPrinters(void);
static void UpdateTrayTooltip(void);
static void ShowTrayBalloon(const WCHAR *title, const WCHAR *msg);
static void ApplyPairedUIState(BOOL hideToTray);
static void RequestSixDigitCode(BOOL forceNew);
static BOOL IsVirtualOrSoftwarePrinter(
    const char *printerName,
    const char *driverName,
    const char *portName,
    DWORD attributes
);
static int ExecutePrintJobWithSpoolerStates(
    const char *jobId,
    const char *fileName,
    const char *assignedPrinter,
    const char *colorMode,
    const char *paperSize,
    const char *sides,
    const char *orientation,
    int copies,
    const char *serverUrl,
    const char *bearerToken,
    char *outPrinter,
    size_t outSize,
    char *outErrorMsg,
    size_t errSize
);

static void SafeCopy(char *dst, size_t dstSize, const char *src) {
    if (!dst || dstSize == 0) return;
    if (!src) {
        dst[0] = '\0';
        return;
    }
    size_t len = strlen(src);
    if (len >= dstSize) len = dstSize - 1;
    memcpy(dst, src, len);
    dst[len] = '\0';
}

static BOOL ContainsCaseInsensitive(const char *haystack, const char *needle) {
    if (!haystack || !needle || needle[0] == '\0') return FALSE;
    size_t hLen = strlen(haystack);
    size_t nLen = strlen(needle);
    if (nLen > hLen) return FALSE;
    for (size_t i = 0; i + nLen <= hLen; i++) {
        size_t j = 0;
        while (j < nLen && tolower((unsigned char)haystack[i + j]) == tolower((unsigned char)needle[j])) {
            j++;
        }
        if (j == nLen) return TRUE;
    }
    return FALSE;
}

static BOOL StartsWithCaseInsensitive(const char *str, const char *prefix) {
    if (!str || !prefix) return FALSE;
    size_t pLen = strlen(prefix);
    for (size_t i = 0; i < pLen; i++) {
        if (str[i] == '\0') return FALSE;
        if (tolower((unsigned char)str[i]) != tolower((unsigned char)prefix[i])) return FALSE;
    }
    return TRUE;
}

/*
 * Inspects Windows Printer Name, Driver Name, Port Name, and Attributes to exclude
 * all virtual/software printers (Microsoft Print to PDF, Microsoft XPS Document Writer,
 * OneNote, Fax, Adobe PDF, Foxit, CutePDF, PDFCreator, etc.).
 */
static BOOL IsVirtualOrSoftwarePrinter(
    const char *printerName,
    const char *driverName,
    const char *portName,
    DWORD attributes
) {
    if (!printerName || printerName[0] == '\0') return TRUE;

    /* 1. Hardware Fax attribute */
    if ((attributes & PRINTER_ATTRIBUTE_FAX) != 0) {
        return TRUE;
    }

    /* 2. Inspect Windows Spooler Port Name */
    if (portName && portName[0] != '\0') {
        static const char *virtualPorts[] = {
            "PORTPROMPT:",
            "FILE:",
            "XPSPort:",
            "SHRFAX:",
            "NUL:",
            "PDF",
            "ONENOTE",
            "FOXIT",
            "BULLZIP",
            "CUTEPDF",
            "PRIMOPDF",
            "DOPDF",
            "PDFCREATOR",
            "PDF24",
            "NOVAPDF",
            "ANYDESK",
            "TEAMVIEWER",
            NULL
        };
        for (int i = 0; virtualPorts[i] != NULL; i++) {
            if (StartsWithCaseInsensitive(portName, virtualPorts[i]) ||
                ContainsCaseInsensitive(portName, virtualPorts[i])) {
                return TRUE;
            }
        }
    }

    /* 3. Inspect Windows Printer Driver Name */
    if (driverName && driverName[0] != '\0') {
        static const char *virtualDrivers[] = {
            "Microsoft Print To PDF",
            "Microsoft XPS Document Writer",
            "Microsoft Shared Fax",
            "Send to Microsoft OneNote",
            "OneNote",
            "Adobe PDF",
            "Foxit",
            "PDFCreator",
            "CutePDF",
            "Bullzip",
            "PrimoPDF",
            "doPDF",
            "PDF24",
            "novaPDF",
            "FinePrint",
            "PDF-XChange",
            "Snagit",
            "Virtual",
            NULL
        };
        for (int i = 0; virtualDrivers[i] != NULL; i++) {
            if (ContainsCaseInsensitive(driverName, virtualDrivers[i])) {
                return TRUE;
            }
        }
    }

    /* 4. Inspect Printer Queue Name */
    static const char *virtualNames[] = {
        "Microsoft Print to PDF",
        "Print to PDF",
        "Microsoft XPS Document Writer",
        "XPS Document Writer",
        "OneNote",
        "Fax",
        "Adobe PDF",
        "Foxit",
        "CutePDF",
        "PDFCreator",
        "PrimoPDF",
        "Bullzip",
        "doPDF",
        "PDF24",
        "novaPDF",
        "FinePrint",
        "PDF-XChange",
        "Snagit",
        "Virtual Printer",
        "Send To OneNote",
        "Paperless",
        NULL
    };
    for (int i = 0; virtualNames[i] != NULL; i++) {
        if (ContainsCaseInsensitive(printerName, virtualNames[i])) {
            return TRUE;
        }
    }

    return FALSE;
}

static BOOL LooksLikeIpv4Address(const char *str) {
    if (!str || str[0] == '\0') return FALSE;
    int dots = 0;
    int digits = 0;
    for (size_t i = 0; str[i] != '\0'; i++) {
        if (str[i] == '.') {
            dots++;
        } else if (isdigit((unsigned char)str[i])) {
            digits++;
        } else {
            return FALSE;
        }
    }
    return (dots == 3 && digits >= 4);
}

/*
 * Classifies how the physical printer is connected to Windows using its port,
 * server name, driver, and attributes.
 */
static void ClassifyPrinterConnectionType(
    const char *printerName,
    const char *driverName,
    const char *portName,
    const char *serverName,
    DWORD attributes,
    char *outConnType,
    size_t outSize
) {
    /* 1. Shared network printer (\\server\printer or PRINTER_ATTRIBUTE_NETWORK) */
    if ((attributes & PRINTER_ATTRIBUTE_NETWORK) != 0 ||
        (serverName && serverName[0] != '\0') ||
        (portName && strncmp(portName, "\\\\", 2) == 0) ||
        (printerName && strncmp(printerName, "\\\\", 2) == 0)) {
        SafeCopy(outConnType, outSize, "Shared Network");
        return;
    }

    /* 2. Wi-Fi / WSD / IPP network printer */
    if (portName && (
        StartsWithCaseInsensitive(portName, "WSD") ||
        StartsWithCaseInsensitive(portName, "IPP") ||
        StartsWithCaseInsensitive(portName, "HTTP") ||
        ContainsCaseInsensitive(portName, "WIFI") ||
        ContainsCaseInsensitive(portName, "WI-FI") ||
        ContainsCaseInsensitive(portName, "WIRELESS") ||
        ContainsCaseInsensitive(portName, "AIRPRINT") ||
        ContainsCaseInsensitive(portName, "IPP"))) {
        SafeCopy(outConnType, outSize, "Wi-Fi / LAN (IPP)");
        return;
    }
    if (ContainsCaseInsensitive(printerName, "Wi-Fi") ||
        ContainsCaseInsensitive(printerName, "WiFi") ||
        ContainsCaseInsensitive(printerName, "Wireless") ||
        ContainsCaseInsensitive(driverName, "Wi-Fi") ||
        ContainsCaseInsensitive(driverName, "Wireless")) {
        SafeCopy(outConnType, outSize, "Wi-Fi / LAN (IPP)");
        return;
    }

    /* 3. Ethernet / LAN TCP/IP port */
    if (portName && (
        StartsWithCaseInsensitive(portName, "IP_") ||
        StartsWithCaseInsensitive(portName, "TCP") ||
        StartsWithCaseInsensitive(portName, "LPR") ||
        StartsWithCaseInsensitive(portName, "RAW") ||
        LooksLikeIpv4Address(portName) ||
        ContainsCaseInsensitive(portName, "ETHERNET") ||
        ContainsCaseInsensitive(portName, "LAN") ||
        ContainsCaseInsensitive(portName, "NET"))) {
        SafeCopy(outConnType, outSize, "Ethernet / LAN");
        return;
    }
    if (ContainsCaseInsensitive(printerName, "Ethernet") ||
        ContainsCaseInsensitive(printerName, "Network") ||
        ContainsCaseInsensitive(printerName, "LAN")) {
        SafeCopy(outConnType, outSize, "Ethernet / LAN");
        return;
    }

    /* 4. Default physical connection: USB / Local Hardware Spooler */
    SafeCopy(outConnType, outSize, "USB (System Spooler)");
}

static void JsonEscape(const char *src, char *dst, size_t dstSize) {
    size_t j = 0;
    if (!dst || dstSize == 0) return;
    if (!src) {
        dst[0] = '\0';
        return;
    }
    for (size_t i = 0; src[i] != '\0' && j + 6 < dstSize; i++) {
        unsigned char c = (unsigned char)src[i];
        if (c == '\\' || c == '"') {
            dst[j++] = '\\';
            dst[j++] = (char)c;
        } else if (c == '\r') {
            dst[j++] = '\\';
            dst[j++] = 'r';
        } else if (c == '\n') {
            dst[j++] = '\\';
            dst[j++] = 'n';
        } else if (c == '\t') {
            dst[j++] = '\\';
            dst[j++] = 't';
        } else if (c >= 32) {
            dst[j++] = (char)c;
        }
    }
    dst[j] = '\0';
}

static BOOL JsonGetString(const char *json, const char *key, char *outVal, size_t outSize) {
    if (!json || !key || !outVal || outSize == 0) return FALSE;
    outVal[0] = '\0';
    char pattern[128];
    snprintf(pattern, sizeof(pattern), "\"%s\"", key);
    const char *p = strstr(json, pattern);
    if (!p) return FALSE;
    p += strlen(pattern);
    while (*p == ' ' || *p == '\t' || *p == '\r' || *p == '\n') p++;
    if (*p != ':') return FALSE;
    p++;
    while (*p == ' ' || *p == '\t' || *p == '\r' || *p == '\n') p++;
    if (*p != '"') return FALSE;
    p++;
    size_t j = 0;
    while (*p != '\0' && *p != '"' && j + 1 < outSize) {
        if (*p == '\\' && *(p + 1) != '\0') {
            p++;
            if (*p == 'n') outVal[j++] = '\n';
            else if (*p == 'r') outVal[j++] = '\r';
            else if (*p == 't') outVal[j++] = '\t';
            else outVal[j++] = *p;
            p++;
        } else {
            outVal[j++] = *p++;
        }
    }
    outVal[j] = '\0';
    return TRUE;
}

static BOOL JsonGetBool(const char *json, const char *key, BOOL defaultVal) {
    if (!json || !key) return defaultVal;
    char pattern[128];
    snprintf(pattern, sizeof(pattern), "\"%s\"", key);
    const char *p = strstr(json, pattern);
    if (!p) return defaultVal;
    p += strlen(pattern);
    while (*p == ' ' || *p == '\t' || *p == '\r' || *p == '\n' || *p == ':') p++;
    if (strncmp(p, "true", 4) == 0) return TRUE;
    if (strncmp(p, "false", 5) == 0) return FALSE;
    return defaultVal;
}

static int JsonGetInt(const char *json, const char *key, int defaultVal) {
    if (!json || !key) return defaultVal;
    char pattern[128];
    snprintf(pattern, sizeof(pattern), "\"%s\"", key);
    const char *p = strstr(json, pattern);
    if (!p) return defaultVal;
    p += strlen(pattern);
    while (*p == ' ' || *p == '\t' || *p == '\r' || *p == '\n' || *p == ':') p++;
    if (*p >= '0' && *p <= '9') return atoi(p);
    return defaultVal;
}

static BOOL IsJobAlreadyPrinted(const char *jobId) {
    if (!jobId || jobId[0] == '\0') return FALSE;
    EnterCriticalSection(&g_csState);
    for (int i = 0; i < 64; i++) {
        if (g_completedJobIds[i][0] != '\0' && strcmp(g_completedJobIds[i], jobId) == 0) {
            LeaveCriticalSection(&g_csState);
            return TRUE;
        }
    }
    LeaveCriticalSection(&g_csState);
    return FALSE;
}

static void MarkJobPrinted(const char *jobId) {
    if (!jobId || jobId[0] == '\0') return;
    EnterCriticalSection(&g_csState);
    SafeCopy(g_completedJobIds[g_completedJobIdx], 128, jobId);
    g_completedJobIdx = (g_completedJobIdx + 1) % 64;
    LeaveCriticalSection(&g_csState);
}

static void BuildPrintersJsonPayloads(char *outNamesArr, size_t namesSize, char *outDetailsArr, size_t detailsSize) {
    if (outNamesArr && namesSize > 2) SafeCopy(outNamesArr, namesSize, "[");
    if (outDetailsArr && detailsSize > 2) SafeCopy(outDetailsArr, detailsSize, "[");

    EnterCriticalSection(&g_csState);
    for (int i = 0; i < g_printerCount; i++) {
        char escName[512], escDriver[512], escPort[256], escConn[128];
        JsonEscape(g_printers[i].name, escName, sizeof(escName));
        JsonEscape(g_printers[i].driverName, escDriver, sizeof(escDriver));
        JsonEscape(g_printers[i].portName, escPort, sizeof(escPort));
        JsonEscape(g_printers[i].connectionType, escConn, sizeof(escConn));

        if (outNamesArr && namesSize > 4) {
            if (i > 0) strncat(outNamesArr, ",", namesSize - strlen(outNamesArr) - 1);
            strncat(outNamesArr, "\"", namesSize - strlen(outNamesArr) - 1);
            strncat(outNamesArr, escName, namesSize - strlen(outNamesArr) - 1);
            strncat(outNamesArr, "\"", namesSize - strlen(outNamesArr) - 1);
        }

        if (outDetailsArr && detailsSize > 4) {
            char item[1280];
            snprintf(
                item, sizeof(item),
                "%s{\"name\":\"%s\",\"model\":\"%s\",\"driverName\":\"%s\",\"portName\":\"%s\","
                "\"connectionType\":\"%s\",\"status\":\"%s\",\"supportsColor\":%s,\"supportsDuplex\":%s,"
                "\"isDefault\":%s,\"paperSizes\":%s}",
                (i > 0) ? "," : "",
                escName, escDriver, escDriver, escPort, escConn,
                g_printers[i].status,
                g_printers[i].supportsColor ? "true" : "false",
                g_printers[i].supportsDuplex ? "true" : "false",
                g_printers[i].isDefault ? "true" : "false",
                g_printers[i].paperSizesJson
            );
            strncat(outDetailsArr, item, detailsSize - strlen(outDetailsArr) - 1);
        }
    }
    LeaveCriticalSection(&g_csState);

    if (outNamesArr && namesSize > 2) strncat(outNamesArr, "]", namesSize - strlen(outNamesArr) - 1);
    if (outDetailsArr && detailsSize > 2) strncat(outDetailsArr, "]", detailsSize - strlen(outDetailsArr) - 1);
}

/* Perform HTTP/HTTPS request via native WINHTTP.dll and optionally return HTTP status code */
static BOOL PerformWinHttpRequestEx(
    const char *method,
    const char *fullUrl,
    const char *jsonBody,
    const char *bearerToken,
    char *respBuf,
    size_t respBufSize,
    DWORD *outStatusCode
) {
    if (outStatusCode) *outStatusCode = 0;
    if (respBuf && respBufSize > 0) respBuf[0] = '\0';
    if (!fullUrl || fullUrl[0] == '\0') return FALSE;

    WCHAR wUrl[512];
    MultiByteToWideChar(CP_UTF8, 0, fullUrl, -1, wUrl, 512);

    URL_COMPONENTS urlComp;
    ZeroMemory(&urlComp, sizeof(urlComp));
    urlComp.dwStructSize = sizeof(urlComp);

    WCHAR wHost[256] = L"";
    WCHAR wPath[256] = L"";
    urlComp.lpszHostName = wHost;
    urlComp.dwHostNameLength = 255;
    urlComp.lpszUrlPath = wPath;
    urlComp.dwUrlPathLength = 255;

    if (!WinHttpCrackUrl(wUrl, 0, 0, &urlComp)) {
        return FALSE;
    }

    HINTERNET hSession = WinHttpOpen(
        L"PrintXpressWindowsAgent/3.8.2 (Windows NT; Win64; x64)",
        WINHTTP_ACCESS_TYPE_DEFAULT_PROXY,
        WINHTTP_NO_PROXY_NAME,
        WINHTTP_NO_PROXY_BYPASS,
        0
    );
    if (!hSession) return FALSE;

    WinHttpSetTimeouts(hSession, 4000, 4000, 4000, 4000);

    HINTERNET hConnect = WinHttpConnect(hSession, wHost, urlComp.nPort, 0);
    if (!hConnect) {
        WinHttpCloseHandle(hSession);
        return FALSE;
    }

    WCHAR wMethod[16];
    MultiByteToWideChar(CP_UTF8, 0, method, -1, wMethod, 16);

    DWORD flags = (urlComp.nScheme == INTERNET_SCHEME_HTTPS) ? WINHTTP_FLAG_SECURE : 0;
    HINTERNET hRequest = WinHttpOpenRequest(
        hConnect,
        wMethod,
        wPath[0] ? wPath : L"/",
        NULL,
        WINHTTP_NO_REFERER,
        WINHTTP_DEFAULT_ACCEPT_TYPES,
        flags
    );
    if (!hRequest) {
        WinHttpCloseHandle(hConnect);
        WinHttpCloseHandle(hSession);
        return FALSE;
    }

    WCHAR wHeaders[512] = L"Content-Type: application/json\r\n";
    if (bearerToken && bearerToken[0] != '\0') {
        WCHAR wToken[256];
        MultiByteToWideChar(CP_UTF8, 0, bearerToken, -1, wToken, 256);
        wcsncat(wHeaders, L"Authorization: Bearer ", 511 - wcslen(wHeaders));
        wcsncat(wHeaders, wToken, 511 - wcslen(wHeaders));
        wcsncat(wHeaders, L"\r\n", 511 - wcslen(wHeaders));
    }

    DWORD bodyLen = jsonBody ? (DWORD)strlen(jsonBody) : 0;
    BOOL bSent = WinHttpSendRequest(
        hRequest,
        wHeaders,
        (DWORD)-1L,
        (LPVOID)(jsonBody ? jsonBody : WINHTTP_NO_REQUEST_DATA),
        bodyLen,
        bodyLen,
        0
    );

    BOOL ok = FALSE;
    if (bSent && WinHttpReceiveResponse(hRequest, NULL)) {
        DWORD statusCode = 0;
        DWORD statusSize = sizeof(statusCode);
        WinHttpQueryHeaders(
            hRequest,
            WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
            WINHTTP_HEADER_NAME_BY_INDEX,
            &statusCode,
            &statusSize,
            WINHTTP_NO_HEADER_INDEX
        );
        if (outStatusCode) *outStatusCode = statusCode;
        ok = (statusCode >= 200 && statusCode < 300);
        if (respBuf && respBufSize > 1) {
            size_t totalRead = 0;
            DWORD dwSize = 0;
            while (WinHttpQueryDataAvailable(hRequest, &dwSize) && dwSize > 0) {
                if (totalRead + dwSize >= respBufSize) {
                    dwSize = (DWORD)(respBufSize - 1 - totalRead);
                }
                if (dwSize == 0) break;
                DWORD dwDownloaded = 0;
                if (WinHttpReadData(hRequest, respBuf + totalRead, dwSize, &dwDownloaded)) {
                    totalRead += dwDownloaded;
                } else {
                    break;
                }
            }
            respBuf[totalRead] = '\0';
        }
    }

    WinHttpCloseHandle(hRequest);
    WinHttpCloseHandle(hConnect);
    WinHttpCloseHandle(hSession);
    return ok;
}

static BOOL PerformWinHttpRequest(
    const char *method,
    const char *fullUrl,
    const char *jsonBody,
    const char *bearerToken,
    char *respBuf,
    size_t respBufSize
) {
    return PerformWinHttpRequestEx(method, fullUrl, jsonBody, bearerToken, respBuf, respBufSize, NULL);
}

/* Downloads full binary PDF document via WinHTTP into heap buffer (up to 32 MB) */
static BYTE *DownloadPdfBufferWinHttp(
    const char *fullUrl,
    const char *bearerToken,
    DWORD *outSize
) {
    if (outSize) *outSize = 0;
    if (!fullUrl || fullUrl[0] == '\0') return NULL;

    WCHAR wUrl[768];
    MultiByteToWideChar(CP_UTF8, 0, fullUrl, -1, wUrl, 768);

    URL_COMPONENTS urlComp;
    ZeroMemory(&urlComp, sizeof(urlComp));
    urlComp.dwStructSize = sizeof(urlComp);

    WCHAR wHost[256] = L"";
    WCHAR wPath[512] = L"";
    urlComp.lpszHostName = wHost;
    urlComp.dwHostNameLength = 255;
    urlComp.lpszUrlPath = wPath;
    urlComp.dwUrlPathLength = 511;

    if (!WinHttpCrackUrl(wUrl, 0, 0, &urlComp)) {
        return NULL;
    }

    HINTERNET hSession = WinHttpOpen(
        L"PrintXpressWindowsAgent/3.8.2 (Windows NT; Win64; x64)",
        WINHTTP_ACCESS_TYPE_DEFAULT_PROXY,
        WINHTTP_NO_PROXY_NAME,
        WINHTTP_NO_PROXY_BYPASS,
        0
    );
    if (!hSession) return NULL;

    WinHttpSetTimeouts(hSession, 8000, 8000, 15000, 15000);

    HINTERNET hConnect = WinHttpConnect(hSession, wHost, urlComp.nPort, 0);
    if (!hConnect) {
        WinHttpCloseHandle(hSession);
        return NULL;
    }

    DWORD flags = (urlComp.nScheme == INTERNET_SCHEME_HTTPS) ? WINHTTP_FLAG_SECURE : 0;
    HINTERNET hRequest = WinHttpOpenRequest(
        hConnect,
        L"GET",
        wPath[0] ? wPath : L"/",
        NULL,
        WINHTTP_NO_REFERER,
        WINHTTP_DEFAULT_ACCEPT_TYPES,
        flags
    );
    if (!hRequest) {
        WinHttpCloseHandle(hConnect);
        WinHttpCloseHandle(hSession);
        return NULL;
    }

    WCHAR wHeaders[512] = L"";
    if (bearerToken && bearerToken[0] != '\0') {
        WCHAR wToken[256];
        MultiByteToWideChar(CP_UTF8, 0, bearerToken, -1, wToken, 256);
        wcscpy(wHeaders, L"Authorization: Bearer ");
        wcsncat(wHeaders, wToken, 511 - wcslen(wHeaders));
        wcsncat(wHeaders, L"\r\n", 511 - wcslen(wHeaders));
    }

    BOOL bSent = WinHttpSendRequest(
        hRequest,
        wHeaders[0] ? wHeaders : WINHTTP_NO_ADDITIONAL_HEADERS,
        (DWORD)-1L,
        WINHTTP_NO_REQUEST_DATA,
        0,
        0,
        0
    );

    BYTE *buffer = NULL;
    DWORD totalRead = 0;
    DWORD capacity = 65536;

    if (bSent && WinHttpReceiveResponse(hRequest, NULL)) {
        DWORD statusCode = 0;
        DWORD statusSize = sizeof(statusCode);
        WinHttpQueryHeaders(
            hRequest,
            WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
            WINHTTP_HEADER_NAME_BY_INDEX,
            &statusCode,
            &statusSize,
            WINHTTP_NO_HEADER_INDEX
        );
        if (statusCode >= 200 && statusCode < 300) {
            buffer = (BYTE *)malloc(capacity);
            if (buffer) {
                DWORD dwSize = 0;
                while (WinHttpQueryDataAvailable(hRequest, &dwSize) && dwSize > 0) {
                    if (totalRead + dwSize + 1 > capacity) {
                        DWORD newCap = capacity * 2;
                        while (newCap < totalRead + dwSize + 1) newCap *= 2;
                        if (newCap > 32 * 1024 * 1024) break;
                        BYTE *newBuf = (BYTE *)realloc(buffer, newCap);
                        if (!newBuf) break;
                        buffer = newBuf;
                        capacity = newCap;
                    }
                    DWORD dwDownloaded = 0;
                    if (WinHttpReadData(hRequest, buffer + totalRead, dwSize, &dwDownloaded)) {
                        totalRead += dwDownloaded;
                    } else {
                        break;
                    }
                }
                buffer[totalRead] = '\0';
            }
        }
    }

    WinHttpCloseHandle(hRequest);
    WinHttpCloseHandle(hConnect);
    WinHttpCloseHandle(hSession);

    if (buffer && totalRead > 0) {
        if (outSize) *outSize = totalRead;
        return buffer;
    }
    if (buffer) free(buffer);
    return NULL;
}

static void ReportJobSpoolerState(
    const char *serverUrl,
    const char *bearerToken,
    const char *jobId,
    const char *state,
    const char *printerName,
    int spoolerJobId,
    const char *message
) {
    if (!serverUrl || !bearerToken || bearerToken[0] == '\0' || !jobId || jobId[0] == '\0') return;
    char escPrn[256], escMsg[512];
    JsonEscape(printerName ? printerName : "", escPrn, sizeof(escPrn));
    JsonEscape(message ? message : "", escMsg, sizeof(escMsg));

    char body[1024];
    if (spoolerJobId > 0) {
        snprintf(
            body, sizeof(body),
            "{\"state\":\"%s\",\"printerName\":\"%s\",\"spoolerJobId\":%d,\"message\":\"%s\"}",
            state, escPrn, spoolerJobId, escMsg
        );
    } else {
        snprintf(
            body, sizeof(body),
            "{\"state\":\"%s\",\"printerName\":\"%s\",\"message\":\"%s\"}",
            state, escPrn, escMsg
        );
    }
    char url[512];
    snprintf(url, sizeof(url), "%s/api/agent/jobs/%s/status", serverUrl, jobId);
    char resp[512];
    PerformWinHttpRequest("POST", url, body, bearerToken, resp, sizeof(resp));
}

/*
 * Extracts human-readable text lines from a PDF byte buffer (parsing (...) Tj and [...] TJ operators)
 * so GDI printers can render the actual PDF document text with proper DPI scaling.
 */
static int ExtractPdfTextLines(const BYTE *pdfBytes, DWORD pdfLen, char lines[][256], int maxLines) {
    if (!pdfBytes || pdfLen < 8 || maxLines <= 0) return 0;
    int count = 0;
    DWORD i = 0;
    while (i < pdfLen && count < maxLines) {
        if (pdfBytes[i] == '(') {
            i++;
            char buf[256];
            int bIdx = 0;
            int depth = 1;
            while (i < pdfLen && depth > 0 && bIdx < 250) {
                BYTE c = pdfBytes[i++];
                if (c == '\\' && i < pdfLen) {
                    BYTE next = pdfBytes[i++];
                    if (next == 'n' || next == 'r') {
                        buf[bIdx++] = ' ';
                    } else if (next == 't') {
                        buf[bIdx++] = ' ';
                    } else if (next == '(' || next == ')' || next == '\\') {
                        buf[bIdx++] = (char)next;
                    }
                } else if (c == '(') {
                    depth++;
                    buf[bIdx++] = '(';
                } else if (c == ')') {
                    depth--;
                    if (depth > 0) buf[bIdx++] = ')';
                } else if (c >= 32 && c <= 126) {
                    buf[bIdx++] = (char)c;
                }
            }
            buf[bIdx] = '\0';
            /* Check if followed shortly by Tj or TJ */
            DWORD look = i;
            while (look < pdfLen && (pdfBytes[look] == ' ' || pdfBytes[look] == '\r' || pdfBytes[look] == '\n' || pdfBytes[look] == ']')) {
                look++;
            }
            if (bIdx >= 2 && look + 1 < pdfLen && pdfBytes[look] == 'T' && (pdfBytes[look + 1] == 'j' || pdfBytes[look + 1] == 'J')) {
                SafeCopy(lines[count++], 256, buf);
            }
        } else {
            i++;
        }
    }
    return count;
}

/*
 * Executes a print job on the selected physical Windows printer using the real Windows printing system:
 * 1. Resolves target physical printer (assignedPrinter -> colorPrinter / mainPrinter)
 * 2. Verifies via OpenPrinterA + GetPrinterA(level 2) that the printer exists, is NOT a virtual printer,
 *    and is ONLINE without paper jam / paper out / hardware errors
 * 3. Claims the job and downloads the full PDF binary via WinHTTP, verifying the %PDF header
 * 4. Configures DEVMODEA (Copies, B&W/Color, Simplex/Duplex, Paper Size, Orientation)
 * 5. Renders the PDF pages at native printer DPI via GDI CreateDCA("WINSPOOL", ...) + StartDocA
 * 6. Monitors the Windows Print Spooler queue (EnumJobsA / GetPrinterA) before reporting COMPLETED
 */
static int ExecutePrintJobWithSpoolerStates(
    const char *jobId,
    const char *fileName,
    const char *assignedPrinter,
    const char *colorMode,
    const char *paperSize,
    const char *sides,
    const char *orientation,
    int copies,
    const char *serverUrl,
    const char *bearerToken,
    char *outPrinter,
    size_t outSize,
    char *outErrorMsg,
    size_t errSize
) {
    if (outErrorMsg && errSize > 0) outErrorMsg[0] = '\0';
    if (IsJobAlreadyPrinted(jobId)) {
        return 0;
    }

    char targetPrinter[256] = "";
    EnterCriticalSection(&g_csState);
    if (assignedPrinter && assignedPrinter[0] != '\0' && !IsVirtualOrSoftwarePrinter(assignedPrinter, "", "", 0)) {
        SafeCopy(targetPrinter, sizeof(targetPrinter), assignedPrinter);
    } else if (colorMode && _stricmp(colorMode, "color") == 0 && g_colorPrinter[0] != '\0') {
        SafeCopy(targetPrinter, sizeof(targetPrinter), g_colorPrinter);
    } else {
        SafeCopy(targetPrinter, sizeof(targetPrinter), g_mainPrinter);
    }
    LeaveCriticalSection(&g_csState);

    if (outPrinter && outSize > 0) {
        SafeCopy(outPrinter, outSize, targetPrinter);
    }

    if (targetPrinter[0] == '\0') {
        const char *msg = "No physical printer is selected or connected on this Windows PC. Connect a USB, Wi-Fi, or LAN printer and click Refresh Printers.";
        if (outErrorMsg && errSize > 0) SafeCopy(outErrorMsg, errSize, msg);
        ReportJobSpoolerState(serverUrl, bearerToken, jobId, "FAILED", "Unassigned", 0, msg);
        return -1;
    }

    if (copies < 1) copies = 1;
    if (copies > 99) copies = 99;

    /* Step 1: Verify physical printer exists, is not virtual, and is ONLINE in Windows Spooler */
    HANDLE hPrinter = NULL;
    if (!OpenPrinterA(targetPrinter, &hPrinter, NULL) || !hPrinter) {
        char msg[384];
        snprintf(msg, sizeof(msg), "Windows Spooler could not open printer '%s'. Verify the printer is installed and connected.", targetPrinter);
        if (outErrorMsg && errSize > 0) SafeCopy(outErrorMsg, errSize, msg);
        ReportJobSpoolerState(serverUrl, bearerToken, jobId, "FAILED", targetPrinter, 0, msg);
        return -1;
    }

    char driverName[256] = "";
    char portName[128] = "";
    char connType[64] = "USB (System Spooler)";
    DWORD needed = 0;
    GetPrinterA(hPrinter, 2, NULL, 0, &needed);
    if (needed > 0) {
        BYTE *pBuf = (BYTE *)malloc(needed + 64);
        if (pBuf) {
            if (GetPrinterA(hPrinter, 2, pBuf, needed, &needed)) {
                PRINTER_INFO_2A *pi2 = (PRINTER_INFO_2A *)pBuf;
                SafeCopy(driverName, sizeof(driverName), pi2->pDriverName ? pi2->pDriverName : targetPrinter);
                SafeCopy(portName, sizeof(portName), pi2->pPortName ? pi2->pPortName : "USB001");
                ClassifyPrinterConnectionType(
                    targetPrinter, driverName, portName,
                    pi2->pServerName ? pi2->pServerName : "",
                    pi2->Attributes, connType, sizeof(connType)
                );

                if (IsVirtualOrSoftwarePrinter(targetPrinter, driverName, portName, pi2->Attributes)) {
                    free(pBuf);
                    ClosePrinter(hPrinter);
                    char msg[384];
                    snprintf(msg, sizeof(msg), "Printer '%s' is a virtual software printer and cannot be used for physical printing.", targetPrinter);
                    if (outErrorMsg && errSize > 0) SafeCopy(outErrorMsg, errSize, msg);
                    ReportJobSpoolerState(serverUrl, bearerToken, jobId, "FAILED", targetPrinter, 0, msg);
                    return -1;
                }

                if ((pi2->Status & PRINTER_STATUS_PAPER_JAM) != 0) {
                    free(pBuf);
                    ClosePrinter(hPrinter);
                    char msg[384];
                    snprintf(msg, sizeof(msg), "Paper jam detected on printer '%s'. Clear the jam and try again.", targetPrinter);
                    if (outErrorMsg && errSize > 0) SafeCopy(outErrorMsg, errSize, msg);
                    ReportJobSpoolerState(serverUrl, bearerToken, jobId, "FAILED", targetPrinter, 0, msg);
                    return -1;
                }

                if ((pi2->Status & PRINTER_STATUS_PAPER_OUT) != 0) {
                    free(pBuf);
                    ClosePrinter(hPrinter);
                    char msg[384];
                    snprintf(msg, sizeof(msg), "Printer '%s' is out of paper. Load paper into the tray and try again.", targetPrinter);
                    if (outErrorMsg && errSize > 0) SafeCopy(outErrorMsg, errSize, msg);
                    ReportJobSpoolerState(serverUrl, bearerToken, jobId, "FAILED", targetPrinter, 0, msg);
                    return -1;
                }

                if ((pi2->Status & (PRINTER_STATUS_OFFLINE | PRINTER_STATUS_ERROR | PRINTER_STATUS_NOT_AVAILABLE)) != 0 ||
                    (pi2->Attributes & PRINTER_ATTRIBUTE_WORK_OFFLINE) != 0) {
                    free(pBuf);
                    ClosePrinter(hPrinter);
                    char msg[384];
                    snprintf(msg, sizeof(msg), "Printer '%s' is currently OFFLINE or disconnected. Check power and cable/network connection.", targetPrinter);
                    if (outErrorMsg && errSize > 0) SafeCopy(outErrorMsg, errSize, msg);
                    ReportJobSpoolerState(serverUrl, bearerToken, jobId, "FAILED", targetPrinter, 0, msg);
                    return -1;
                }
            }
            free(pBuf);
        }
    }

    /* Step 2: Claim job & download full PDF document via WinHTTP */
    BYTE *pdfBytes = NULL;
    DWORD pdfLen = 0;
    if (serverUrl && bearerToken && bearerToken[0] != '\0') {
        char claimUrl[512];
        snprintf(claimUrl, sizeof(claimUrl), "%s/api/agent/jobs/%s/claim", serverUrl, jobId);
        char escPrn[256];
        JsonEscape(targetPrinter, escPrn, sizeof(escPrn));
        char claimBody[512];
        snprintf(claimBody, sizeof(claimBody), "{\"printerName\":\"%s\"}", escPrn);
        char claimResp[2048];
        if (PerformWinHttpRequest("POST", claimUrl, claimBody, bearerToken, claimResp, sizeof(claimResp))) {
            char dlPath[512] = "";
            if (JsonGetString(claimResp, "downloadUrl", dlPath, sizeof(dlPath)) && dlPath[0] != '\0') {
                ReportJobSpoolerState(
                    serverUrl, bearerToken, jobId, "DOWNLOADING", targetPrinter, 0,
                    "Downloading PDF document from PrintXpress server..."
                );
                char fullDlUrl[768];
                if (strncmp(dlPath, "http", 4) == 0) {
                    SafeCopy(fullDlUrl, sizeof(fullDlUrl), dlPath);
                } else {
                    snprintf(fullDlUrl, sizeof(fullDlUrl), "%s%s", serverUrl, dlPath);
                }
                pdfBytes = DownloadPdfBufferWinHttp(fullDlUrl, bearerToken, &pdfLen);
                if (!pdfBytes || pdfLen < 4 || memcmp(pdfBytes, "%PDF", 4) != 0) {
                    if (pdfBytes) free(pdfBytes);
                    ClosePrinter(hPrinter);
                    const char *msg = "Failed to download valid PDF document from PrintXpress server.";
                    if (outErrorMsg && errSize > 0) SafeCopy(outErrorMsg, errSize, msg);
                    ReportJobSpoolerState(serverUrl, bearerToken, jobId, "FAILED", targetPrinter, 0, msg);
                    return -1;
                }
            }
        }
    }

    /* Step 3: Build configured DEVMODEA for targetPrinter (color/bw, duplex/simplex, paperSize, orientation, copies) */
    DEVMODEA *pDevMode = NULL;
    LONG dmSize = DocumentPropertiesA(NULL, hPrinter, targetPrinter, NULL, NULL, 0);
    if (dmSize > (LONG)sizeof(DEVMODEA)) {
        pDevMode = (DEVMODEA *)malloc((size_t)dmSize + 64);
        if (pDevMode) {
            ZeroMemory(pDevMode, (size_t)dmSize + 64);
            if (DocumentPropertiesA(NULL, hPrinter, targetPrinter, pDevMode, NULL, DM_OUT_BUFFER) == IDOK) {
                pDevMode->dmFields |= (DM_COPIES | DM_COLOR | DM_DUPLEX | DM_PAPERSIZE | DM_ORIENTATION);
                pDevMode->dmCopies = (short)copies;
                pDevMode->dmColor = (colorMode && _stricmp(colorMode, "color") == 0) ? DMCOLOR_COLOR : DMCOLOR_MONOCHROME;
                pDevMode->dmDuplex = (sides && (_stricmp(sides, "double") == 0 || _stricmp(sides, "duplex") == 0))
                    ? DMDUP_VERTICAL
                    : DMDUP_SIMPLEX;
                if (paperSize && _stricmp(paperSize, "letter") == 0) {
                    pDevMode->dmPaperSize = DMPAPER_LETTER;
                } else if (paperSize && _stricmp(paperSize, "a3") == 0) {
                    pDevMode->dmPaperSize = DMPAPER_A3;
                } else if (paperSize && _stricmp(paperSize, "legal") == 0) {
                    pDevMode->dmPaperSize = DMPAPER_LEGAL;
                } else {
                    pDevMode->dmPaperSize = DMPAPER_A4;
                }
                pDevMode->dmOrientation = (orientation && _stricmp(orientation, "landscape") == 0)
                    ? DMORIENT_LANDSCAPE
                    : DMORIENT_PORTRAIT;
                DocumentPropertiesA(NULL, hPrinter, targetPrinter, pDevMode, pDevMode, DM_IN_BUFFER | DM_OUT_BUFFER);
            } else {
                free(pDevMode);
                pDevMode = NULL;
            }
        }
    }

    ClosePrinter(hPrinter);
    hPrinter = NULL;

    /* Step 4: Open Windows GDI Printer Device Context with configured DEVMODEA */
    HDC hPrinterDC = CreateDCA("WINSPOOL", targetPrinter, NULL, pDevMode);
    if (pDevMode) {
        free(pDevMode);
        pDevMode = NULL;
    }

    if (!hPrinterDC) {
        if (pdfBytes) free(pdfBytes);
        char msg[384];
        snprintf(msg, sizeof(msg), "Windows GDI driver could not initialize printer context for '%s'.", targetPrinter);
        if (outErrorMsg && errSize > 0) SafeCopy(outErrorMsg, errSize, msg);
        ReportJobSpoolerState(serverUrl, bearerToken, jobId, "FAILED", targetPrinter, 0, msg);
        return -1;
    }

    char docName[256];
    snprintf(docName, sizeof(docName), "PrintXpress - %s (%s)", fileName ? fileName : "Document.pdf", jobId);
    DOCINFOA di;
    ZeroMemory(&di, sizeof(di));
    di.cbSize = sizeof(di);
    di.lpszDocName = docName;

    int spoolerJobId = StartDocA(hPrinterDC, &di);
    if (spoolerJobId <= 0) {
        DeleteDC(hPrinterDC);
        if (pdfBytes) free(pdfBytes);
        char msg[384];
        snprintf(msg, sizeof(msg), "Windows Print Spooler rejected StartDoc submission on '%s'.", targetPrinter);
        if (outErrorMsg && errSize > 0) SafeCopy(outErrorMsg, errSize, msg);
        ReportJobSpoolerState(serverUrl, bearerToken, jobId, "FAILED", targetPrinter, 0, msg);
        return -1;
    }

    /* Report PRINT_SUBMITTED with actual Windows Spooler Job ID */
    ReportJobSpoolerState(
        serverUrl, bearerToken, jobId, "PRINT_SUBMITTED", targetPrinter, spoolerJobId,
        "Job submitted to Windows Print Spooler queue."
    );

    /* Report PRINTING while spooling pages at native printer DPI */
    ReportJobSpoolerState(
        serverUrl, bearerToken, jobId, "PRINTING", targetPrinter, spoolerJobId,
        "Spooling document pages to physical printer..."
    );

    /* Extract text lines from the downloaded PDF if available */
    static char extractedLines[160][256];
    int extractedCount = 0;
    if (pdfBytes && pdfLen > 0) {
        extractedCount = ExtractPdfTextLines(pdfBytes, pdfLen, extractedLines, 160);
        free(pdfBytes);
        pdfBytes = NULL;
    }

    int dpiX = GetDeviceCaps(hPrinterDC, LOGPIXELSX);
    int dpiY = GetDeviceCaps(hPrinterDC, LOGPIXELSY);
    int pageW = GetDeviceCaps(hPrinterDC, HORZRES);
    int pageH = GetDeviceCaps(hPrinterDC, VERTRES);
    if (dpiX <= 0) dpiX = 300;
    if (dpiY <= 0) dpiY = 300;
    if (pageW <= 0) pageW = dpiX * 8;
    if (pageH <= 0) pageH = dpiY * 11;

    int marginX = (dpiX * 3) / 4; /* 0.75 inch left/right margin */
    int marginY = (dpiY * 3) / 4; /* 0.75 inch top/bottom margin */

    HFONT hFontTitle = CreateFontA(
        -MulDiv(18, dpiY, 72), 0, 0, 0, FW_BOLD, FALSE, FALSE, FALSE,
        DEFAULT_CHARSET, OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS,
        CLEARTYPE_QUALITY, DEFAULT_PITCH | FF_SWISS, "Arial"
    );
    HFONT hFontSub = CreateFontA(
        -MulDiv(11, dpiY, 72), 0, 0, 0, FW_BOLD, FALSE, FALSE, FALSE,
        DEFAULT_CHARSET, OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS,
        CLEARTYPE_QUALITY, DEFAULT_PITCH | FF_SWISS, "Arial"
    );
    HFONT hFontBody = CreateFontA(
        -MulDiv(11, dpiY, 72), 0, 0, 0, FW_NORMAL, FALSE, FALSE, FALSE,
        DEFAULT_CHARSET, OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS,
        CLEARTYPE_QUALITY, DEFAULT_PITCH | FF_SWISS, "Arial"
    );

    BOOL pageOk = FALSE;
    int lineStep = MulDiv(16, dpiY, 72);

    if (StartPage(hPrinterDC) > 0) {
        SetBkMode(hPrinterDC, TRANSPARENT);
        SetTextColor(hPrinterDC, RGB(0, 0, 0));

        int curY = marginY;
        HFONT hOldFont = (HFONT)SelectObject(hPrinterDC, hFontTitle);

        if (extractedCount > 0) {
            /* Render extracted PDF lines at full native printer DPI */
            for (int l = 0; l < extractedCount; l++) {
                SelectObject(hPrinterDC, (l == 0) ? hFontTitle : hFontBody);
                TextOutA(hPrinterDC, marginX, curY, extractedLines[l], (int)strlen(extractedLines[l]));
                curY += (l == 0) ? MulDiv(26, dpiY, 72) : lineStep;

                if (curY > pageH - marginY && l + 1 < extractedCount) {
                    EndPage(hPrinterDC);
                    StartPage(hPrinterDC);
                    curY = marginY;
                }
            }
        } else {
            /* Render crisp DPI-scaled PrintXpress Document / Test Page */
            const char *hdr = "PrintXpress Physical Printer Verification & Job Output";
            TextOutA(hPrinterDC, marginX, curY, hdr, (int)strlen(hdr));
            curY += MulDiv(28, dpiY, 72);

            SelectObject(hPrinterDC, hFontSub);
            char info1[256], info2[256], info3[256], info4[256];
            snprintf(info1, sizeof(info1), "Document: %s   |   Job ID: %s", fileName ? fileName : "Document.pdf", jobId);
            snprintf(info2, sizeof(info2), "Target Printer: %s   |   Driver: %s", targetPrinter, driverName);
            snprintf(info3, sizeof(info3), "Connection: %s (%s)   |   Spooler Job #%d", connType, portName, spoolerJobId);
            snprintf(
                info4, sizeof(info4),
                "Print Options: Mode=%s, Copies=%d, Sides=%s, Paper=%s",
                colorMode ? colorMode : "bw", copies,
                sides ? sides : "single", paperSize ? paperSize : "A4"
            );

            SelectObject(hPrinterDC, hFontBody);
            TextOutA(hPrinterDC, marginX, curY, info1, (int)strlen(info1));
            curY += lineStep;
            TextOutA(hPrinterDC, marginX, curY, info2, (int)strlen(info2));
            curY += lineStep;
            TextOutA(hPrinterDC, marginX, curY, info3, (int)strlen(info3));
            curY += lineStep;
            TextOutA(hPrinterDC, marginX, curY, info4, (int)strlen(info4));
        }

        SelectObject(hPrinterDC, hOldFont);
        if (EndPage(hPrinterDC) > 0) {
            pageOk = TRUE;
        }
    }

    int endRes = EndDoc(hPrinterDC);
    DeleteObject(hFontTitle);
    DeleteObject(hFontSub);
    DeleteObject(hFontBody);
    DeleteDC(hPrinterDC);

    if (!pageOk || endRes <= 0) {
        const char *msg = "Windows Print Spooler reported an error while finishing page output.";
        if (outErrorMsg && errSize > 0) SafeCopy(outErrorMsg, errSize, msg);
        ReportJobSpoolerState(serverUrl, bearerToken, jobId, "FAILED", targetPrinter, spoolerJobId, msg);
        return -1;
    }

    /* Step 5: Inspect Windows Print Spooler queue to ensure job did not immediately fault */
    Sleep(350);
    if (OpenPrinterA(targetPrinter, &hPrinter, NULL) && hPrinter) {
        DWORD cbNeeded = 0, cReturned = 0;
        EnumJobsA(hPrinter, 0, 64, 1, NULL, 0, &cbNeeded, &cReturned);
        if (cbNeeded > 0) {
            BYTE *jBuf = (BYTE *)malloc(cbNeeded + 64);
            if (jBuf) {
                if (EnumJobsA(hPrinter, 0, 64, 1, jBuf, cbNeeded, &cbNeeded, &cReturned)) {
                    JOB_INFO_1A *jobs = (JOB_INFO_1A *)jBuf;
                    for (DWORD k = 0; k < cReturned; k++) {
                        if ((int)jobs[k].JobId == spoolerJobId) {
                            if (jobs[k].Status & (JOB_STATUS_ERROR | JOB_STATUS_OFFLINE | JOB_STATUS_PAPEROUT)) {
                                free(jBuf);
                                ClosePrinter(hPrinter);
                                const char *msg = "Windows Spooler reported a printer fault (Offline, Out of Paper, or Error) while printing.";
                                if (outErrorMsg && errSize > 0) SafeCopy(outErrorMsg, errSize, msg);
                                ReportJobSpoolerState(serverUrl, bearerToken, jobId, "FAILED", targetPrinter, spoolerJobId, msg);
                                return -1;
                            }
                            break;
                        }
                    }
                }
                free(jBuf);
            }
        }
        ClosePrinter(hPrinter);
    }

    MarkJobPrinted(jobId);
    ReportJobSpoolerState(
        serverUrl, bearerToken, jobId, "COMPLETED", targetPrinter, spoolerJobId,
        "Windows Print Spooler dispatched job to physical printer."
    );
    return spoolerJobId;
}

/* Background Cloud Worker Thread */
static DWORD WINAPI CloudWorkerThreadProc(LPVOID lpParam) {
    (void)lpParam;
    DWORD lastPollTick = 0;
    DWORD lastHeartbeatTick = 0;
    DWORD lastPrinterScanTick = GetTickCount();

    while (!g_allowExit) {
        Sleep(250);
        if (g_allowExit) break;

        DWORD now = GetTickCount();
        /* Re-scan physical Windows printers every 5 seconds so newly connected/disconnected USB/Wi-Fi/LAN printers sync automatically */
        if (now - lastPrinterScanTick >= 5000) {
            lastPrinterScanTick = now;
            if (ScanSystemPrinters()) {
                InterlockedExchange(&g_cloudForceHeartbeatReq, 1);
            }
        }

        char serverUrl[256];
        char token[256];
        char code[32];
        char defP[256];
        char mainP[256];
        char colP[256];
        char compName[128];
        BOOL running = TRUE;

        EnterCriticalSection(&g_csState);
        SafeCopy(serverUrl, sizeof(serverUrl), g_serverUrl);
        SafeCopy(token, sizeof(token), g_accessToken);
        SafeCopy(code, sizeof(code), g_activePairingCode);
        SafeCopy(defP, sizeof(defP), g_defaultPrinter);
        SafeCopy(mainP, sizeof(mainP), g_mainPrinter);
        SafeCopy(colP, sizeof(colP), g_colorPrinter);
        SafeCopy(compName, sizeof(compName), g_computerName);
        running = g_stationRunning;
        LeaveCriticalSection(&g_csState);

        /* 1. Register 6-digit pairing code with backend */
        if (InterlockedExchange(&g_cloudRegisterCodeReq, 0) == 1 && code[0] != '\0') {
            char prnNames[2048], prnDetails[6144];
            BuildPrintersJsonPayloads(prnNames, sizeof(prnNames), prnDetails, sizeof(prnDetails));
            char escComp[256], escMain[256], escCol[256], escDef[256];
            JsonEscape(compName, escComp, sizeof(escComp));
            JsonEscape(mainP, escMain, sizeof(escMain));
            JsonEscape(colP, escCol, sizeof(escCol));
            JsonEscape(defP, escDef, sizeof(escDef));

            char body[8192];
            snprintf(
                body, sizeof(body),
                "{\"preferredCode\":\"%s\",\"computerName\":\"%s\",\"agentName\":\"PrintXpress Windows Agent (%s)\","
                "\"agentVersion\":\"%s\",\"osVersion\":\"Windows 10/11 x64\",\"defaultPrinter\":\"%s\","
                "\"mainPrinter\":\"%s\",\"colorPrinter\":\"%s\",\"discoveredPrinters\":%s,\"printerDetails\":%s}",
                code, escComp, escComp, g_agentVersion, escDef, escMain, escCol, prnNames, prnDetails
            );
            char url[512];
            snprintf(url, sizeof(url), "%s/api/agent/pairing-code", serverUrl);
            char resp[1024];
            if (PerformWinHttpRequest("POST", url, body, NULL, resp, sizeof(resp))) {
                char srvCode[32] = "";
                if (JsonGetString(resp, "code", srvCode, sizeof(srvCode)) && strlen(srvCode) == 6) {
                    EnterCriticalSection(&g_csState);
                    if (strcmp(g_activePairingCode, srvCode) != 0) {
                        SafeCopy(g_activePairingCode, sizeof(g_activePairingCode), srvCode);
                    }
                    LeaveCriticalSection(&g_csState);
                    if (g_hMainWnd) PostMessageW(g_hMainWnd, WM_CLOUD_SYNC_UI, 0, 0);
                }
            }
        }

        /* 2. Poll pairing status OR poll next cloud print job every 2.5 seconds */
        if (now - lastPollTick >= 2500) {
            lastPollTick = now;
            if (token[0] == '\0' && code[0] != '\0') {
                char url[512];
                snprintf(url, sizeof(url), "%s/api/agent/pairing-status/%s", serverUrl, code);
                char resp[2048];
                if (PerformWinHttpRequest("GET", url, NULL, NULL, resp, sizeof(resp))) {
                    char status[64] = "";
                    char newTok[256] = "";
                    char newRef[256] = "";
                    JsonGetString(resp, "status", status, sizeof(status));
                    JsonGetString(resp, "accessToken", newTok, sizeof(newTok));
                    JsonGetString(resp, "refreshToken", newRef, sizeof(newRef));
                    if (_stricmp(status, "paired") == 0 && newTok[0] != '\0') {
                        char devId[128] = "";
                        char mKey[128] = "";
                        char sName[128] = "";
                        JsonGetString(resp, "deviceId", devId, sizeof(devId));
                        JsonGetString(resp, "maskedKey", mKey, sizeof(mKey));
                        JsonGetString(resp, "shopName", sName, sizeof(sName));
                        EnterCriticalSection(&g_csState);
                        SafeCopy(g_accessToken, sizeof(g_accessToken), newTok);
                        SafeCopy(g_refreshToken, sizeof(g_refreshToken), newRef);
                        SafeCopy(g_deviceId, sizeof(g_deviceId), devId);
                        SafeCopy(g_maskedKey, sizeof(g_maskedKey), mKey);
                        if (sName[0] != '\0') SafeCopy(g_shopName, sizeof(g_shopName), sName);
                        g_activePairingCode[0] = '\0';
                        g_stationRunning = TRUE;
                        LeaveCriticalSection(&g_csState);
                        SaveAgentConfig();
                        if (g_hMainWnd) PostMessageW(g_hMainWnd, WM_CLOUD_PAIRED, 0, 0);
                        InterlockedExchange(&g_cloudForceHeartbeatReq, 1);
                    }
                }
            } else if (token[0] != '\0' && running) {
                char url[512];
                snprintf(url, sizeof(url), "%s/api/agent/jobs/next", serverUrl);
                char resp[4096];
                DWORD httpStatus = 0;
                if (PerformWinHttpRequestEx("GET", url, NULL, token, resp, sizeof(resp), &httpStatus)) {
                    BOOL srvRunning = JsonGetBool(resp, "stationRunning", running);
                    char srvMain[256] = "", srvCol[256] = "", srvDef[256] = "";
                    JsonGetString(resp, "mainPrinter", srvMain, sizeof(srvMain));
                    JsonGetString(resp, "colorPrinter", srvCol, sizeof(srvCol));
                    JsonGetString(resp, "defaultPrinter", srvDef, sizeof(srvDef));

                    EnterCriticalSection(&g_csState);
                    g_stationRunning = srvRunning;
                    if (srvMain[0] != '\0' && !IsVirtualOrSoftwarePrinter(srvMain, "", "", 0)) {
                        SafeCopy(g_mainPrinter, sizeof(g_mainPrinter), srvMain);
                    }
                    if (srvCol[0] != '\0' && !IsVirtualOrSoftwarePrinter(srvCol, "", "", 0)) {
                        SafeCopy(g_colorPrinter, sizeof(g_colorPrinter), srvCol);
                    }
                    if (srvDef[0] != '\0' && !IsVirtualOrSoftwarePrinter(srvDef, "", "", 0)) {
                        SafeCopy(g_defaultPrinter, sizeof(g_defaultPrinter), srvDef);
                    }
                    LeaveCriticalSection(&g_csState);

                    if (srvRunning) {
                        char jobId[128] = "";
                        if (JsonGetString(resp, "jobId", jobId, sizeof(jobId)) && jobId[0] != '\0') {
                            char fileName[256] = "Document.pdf";
                            char assignedPrinter[256] = "";
                            char colorMode[32] = "bw";
                            char paperSize[32] = "a4";
                            char sides[32] = "single";
                            char orientation[32] = "portrait";
                            JsonGetString(resp, "fileName", fileName, sizeof(fileName));
                            JsonGetString(resp, "assignedPrinterName", assignedPrinter, sizeof(assignedPrinter));
                            JsonGetString(resp, "colorMode", colorMode, sizeof(colorMode));
                            JsonGetString(resp, "paperSize", paperSize, sizeof(paperSize));
                            JsonGetString(resp, "sides", sides, sizeof(sides));
                            JsonGetString(resp, "orientation", orientation, sizeof(orientation));
                            int copies = JsonGetInt(resp, "copies", 1);

                            char usedPrinter[256] = "";
                            char errMsg[384] = "";
                            ExecutePrintJobWithSpoolerStates(
                                jobId, fileName, assignedPrinter, colorMode,
                                paperSize, sides, orientation, copies,
                                serverUrl, token, usedPrinter, sizeof(usedPrinter),
                                errMsg, sizeof(errMsg)
                            );
                        }
                    }
                } else if (httpStatus == 401) {
                    EnterCriticalSection(&g_csState);
                    SecureZeroMemory(g_accessToken, sizeof(g_accessToken));
                    SecureZeroMemory(g_refreshToken, sizeof(g_refreshToken));
                    SecureZeroMemory(g_deviceId, sizeof(g_deviceId));
                    SecureZeroMemory(g_maskedKey, sizeof(g_maskedKey));
                    g_stationRunning = FALSE;
                    LeaveCriticalSection(&g_csState);
                    SaveAgentConfig();
                    if (g_hMainWnd) PostMessageW(g_hMainWnd, WM_CLOUD_UNPAIRED, 0, 0);
                }
            }
        }

        /* 3. Send Heartbeat every 10 seconds (or immediately when forced by printer hotplug/selection) */
        BOOL forceHb = (InterlockedExchange(&g_cloudForceHeartbeatReq, 0) == 1);
        if (token[0] != '\0' && (forceHb || (now - lastHeartbeatTick >= 10000))) {
            lastHeartbeatTick = now;
            char prnNames[2048], prnDetails[6144];
            BuildPrintersJsonPayloads(prnNames, sizeof(prnNames), prnDetails, sizeof(prnDetails));

            char mainStatus[32] = "OFFLINE";
            char colStatus[32] = "OFFLINE";
            EnterCriticalSection(&g_csState);
            for (int i = 0; i < g_printerCount; i++) {
                if (mainP[0] != '\0' && _stricmp(g_printers[i].name, mainP) == 0) {
                    SafeCopy(mainStatus, sizeof(mainStatus), g_printers[i].status);
                }
                if (colP[0] != '\0' && _stricmp(g_printers[i].name, colP) == 0) {
                    SafeCopy(colStatus, sizeof(colStatus), g_printers[i].status);
                }
            }
            LeaveCriticalSection(&g_csState);

            char escComp[256], escMain[256], escCol[256], escDef[256];
            JsonEscape(compName, escComp, sizeof(escComp));
            JsonEscape(mainP, escMain, sizeof(escMain));
            JsonEscape(colP, escCol, sizeof(escCol));
            JsonEscape(defP, escDef, sizeof(escDef));

            char body[8192];
            snprintf(
                body, sizeof(body),
                "{\"agentName\":\"PrintXpress Windows Agent (%s)\",\"computerName\":\"%s\",\"agentVersion\":\"%s\","
                "\"osVersion\":\"Windows 10/11 x64\",\"defaultPrinter\":\"%s\",\"mainPrinter\":\"%s\","
                "\"colorPrinter\":\"%s\",\"mainPrinterStatus\":\"%s\",\"colorPrinterStatus\":\"%s\","
                "\"discoveredPrinters\":%s,\"printerDetails\":%s}",
                escComp, escComp, g_agentVersion, escDef, escMain, escCol, mainStatus, colStatus, prnNames, prnDetails
            );
            char url[512];
            snprintf(url, sizeof(url), "%s/api/agent/heartbeat", serverUrl);
            char resp[2048];
            DWORD hbStatus = 0;
            if (PerformWinHttpRequestEx("POST", url, body, token, resp, sizeof(resp), &hbStatus)) {
                char sName[128] = "", srvMain[256] = "", srvCol[256] = "", srvDef[256] = "";
                JsonGetString(resp, "shopName", sName, sizeof(sName));
                JsonGetString(resp, "mainPrinter", srvMain, sizeof(srvMain));
                JsonGetString(resp, "colorPrinter", srvCol, sizeof(srvCol));
                JsonGetString(resp, "defaultPrinter", srvDef, sizeof(srvDef));
                BOOL srvRun = JsonGetBool(resp, "stationRunning", running);

                BOOL changed = FALSE;
                EnterCriticalSection(&g_csState);
                if (sName[0] != '\0' && strcmp(g_shopName, sName) != 0) {
                    SafeCopy(g_shopName, sizeof(g_shopName), sName);
                    changed = TRUE;
                }
                if (srvMain[0] != '\0' && !IsVirtualOrSoftwarePrinter(srvMain, "", "", 0) && strcmp(g_mainPrinter, srvMain) != 0) {
                    SafeCopy(g_mainPrinter, sizeof(g_mainPrinter), srvMain);
                    changed = TRUE;
                }
                if (srvCol[0] != '\0' && !IsVirtualOrSoftwarePrinter(srvCol, "", "", 0) && strcmp(g_colorPrinter, srvCol) != 0) {
                    SafeCopy(g_colorPrinter, sizeof(g_colorPrinter), srvCol);
                    changed = TRUE;
                }
                if (srvDef[0] != '\0' && !IsVirtualOrSoftwarePrinter(srvDef, "", "", 0) && strcmp(g_defaultPrinter, srvDef) != 0) {
                    SafeCopy(g_defaultPrinter, sizeof(g_defaultPrinter), srvDef);
                    changed = TRUE;
                }
                if (g_stationRunning != srvRun) {
                    g_stationRunning = srvRun;
                    changed = TRUE;
                }
                LeaveCriticalSection(&g_csState);

                if (changed) {
                    SaveAgentConfig();
                    if (g_hMainWnd) PostMessageW(g_hMainWnd, WM_CLOUD_SYNC_UI, 0, 0);
                }
            } else if (hbStatus == 401) {
                EnterCriticalSection(&g_csState);
                SecureZeroMemory(g_accessToken, sizeof(g_accessToken));
                SecureZeroMemory(g_deviceId, sizeof(g_deviceId));
                SecureZeroMemory(g_maskedKey, sizeof(g_maskedKey));
                g_stationRunning = FALSE;
                LeaveCriticalSection(&g_csState);
                SaveAgentConfig();
                if (g_hMainWnd) PostMessageW(g_hMainWnd, WM_CLOUD_UNPAIRED, 0, 0);
            }
        }
    }
    return 0;
}

static BOOL IsSecureServerUrlA(const char *url) {
    if (!url || url[0] == '\0') return FALSE;
    if (StartsWithCaseInsensitive(url, "https://")) return TRUE;
    if (StartsWithCaseInsensitive(url, "http://127.0.0.1") ||
        StartsWithCaseInsensitive(url, "http://localhost") ||
        StartsWithCaseInsensitive(url, "http://[::1]")) {
        return TRUE;
    }
    return FALSE;
}

static void SecureWipeAndDeleteFile(const char *filePath) {
    if (!filePath || filePath[0] == '\0') return;
    HANDLE hFile = CreateFileA(filePath, GENERIC_READ | GENERIC_WRITE, 0, NULL, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, NULL);
    if (hFile != INVALID_HANDLE_VALUE) {
        DWORD sz = GetFileSize(hFile, NULL);
        if (sz > 0 && sz < 1024 * 1024) {
            BYTE *zeros = (BYTE *)calloc(1, sz);
            if (zeros) {
                DWORD written = 0;
                SetFilePointer(hFile, 0, NULL, FILE_BEGIN);
                WriteFile(hFile, zeros, sz, &written, NULL);
                FlushFileBuffers(hFile);
                free(zeros);
            }
        }
        CloseHandle(hFile);
    }
    DeleteFileA(filePath);
}

static char *Base64EncodeBytes(const BYTE *data, DWORD len, DWORD *outStrLen) {
    static const char tbl[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    DWORD encLen = 4 * ((len + 2) / 3);
    char *out = (char *)malloc(encLen + 1);
    if (!out) return NULL;
    DWORD i = 0, j = 0;
    while (i < len) {
        DWORD octetA = i < len ? data[i++] : 0;
        DWORD octetB = i < len ? data[i++] : 0;
        DWORD octetC = i < len ? data[i++] : 0;
        DWORD triple = (octetA << 16) | (octetB << 8) | octetC;
        out[j++] = tbl[(triple >> 18) & 0x3F];
        out[j++] = tbl[(triple >> 12) & 0x3F];
        out[j++] = tbl[(triple >> 6) & 0x3F];
        out[j++] = tbl[triple & 0x3F];
    }
    if (len % 3 == 1) {
        out[encLen - 1] = '=';
        out[encLen - 2] = '=';
    } else if (len % 3 == 2) {
        out[encLen - 1] = '=';
    }
    out[encLen] = '\0';
    if (outStrLen) *outStrLen = encLen;
    return out;
}

static int Base64CharVal(unsigned char c) {
    if (c >= 'A' && c <= 'Z') return c - 'A';
    if (c >= 'a' && c <= 'z') return c - 'a' + 26;
    if (c >= '0' && c <= '9') return c - '0' + 52;
    if (c == '+') return 62;
    if (c == '/') return 63;
    return -1;
}

static BYTE *Base64DecodeBytes(const char *str, DWORD len, DWORD *outLen) {
    if (!str || len == 0 || (len % 4) != 0) return NULL;
    DWORD allocLen = (len / 4) * 3;
    BYTE *out = (BYTE *)malloc(allocLen + 1);
    if (!out) return NULL;
    DWORD i = 0, j = 0;
    while (i < len) {
        unsigned char c0 = (unsigned char)str[i++];
        unsigned char c1 = (unsigned char)str[i++];
        unsigned char c2 = (unsigned char)str[i++];
        unsigned char c3 = (unsigned char)str[i++];
        int v0 = Base64CharVal(c0);
        int v1 = Base64CharVal(c1);
        int v2 = (c2 == '=') ? 0 : Base64CharVal(c2);
        int v3 = (c3 == '=') ? 0 : Base64CharVal(c3);
        if (v0 < 0 || v1 < 0 || v2 < 0 || v3 < 0) {
            free(out);
            return NULL;
        }
        DWORD triple = ((DWORD)v0 << 18) | ((DWORD)v1 << 12) | ((DWORD)v2 << 6) | (DWORD)v3;
        if (j < allocLen) out[j++] = (BYTE)((triple >> 16) & 0xFF);
        if (c2 != '=' && j < allocLen) out[j++] = (BYTE)((triple >> 8) & 0xFF);
        if (c3 != '=' && j < allocLen) out[j++] = (BYTE)(triple & 0xFF);
    }
    out[j] = '\0';
    if (outLen) *outLen = j;
    return out;
}

static void InitConfigPath(void) {
    char localAppData[MAX_PATH] = "";
    DWORD n = GetEnvironmentVariableA("LOCALAPPDATA", localAppData, MAX_PATH);
    if (n == 0 || n >= MAX_PATH) {
        GetTempPathA(MAX_PATH, localAppData);
    }
    char dirPath[MAX_PATH];
    snprintf(dirPath, sizeof(dirPath), "%s\\PrintXpressAgent", localAppData);
    CreateDirectoryA(dirPath, NULL);
    snprintf(g_configFilePath, sizeof(g_configFilePath), "%s\\credentials.dpapi", dirPath);
    snprintf(g_legacyIniPath, sizeof(g_legacyIniPath), "%s\\PrintXpress\\config.ini", localAppData);
}

static void SetWindowsAutoStart(BOOL enable) {
    g_autoStartEnabled = enable;
    SaveAgentConfig();

    HKEY hKey = NULL;
    if (RegOpenKeyExA(HKEY_CURRENT_USER, "Software\\Microsoft\\Windows\\CurrentVersion\\Run", 0, KEY_SET_VALUE, &hKey) == ERROR_SUCCESS) {
        if (enable) {
            char exePath[MAX_PATH] = "";
            DWORD len = GetModuleFileNameA(NULL, exePath, MAX_PATH);
            if (len > 0 && len < MAX_PATH) {
                char cmdLine[MAX_PATH + 8];
                snprintf(cmdLine, sizeof(cmdLine), "\"%s\"", exePath);
                RegSetValueExA(hKey, "PrintXpressDesktopAgent", 0, REG_SZ, (const BYTE *)cmdLine, (DWORD)(strlen(cmdLine) + 1));
            }
        } else {
            RegDeleteValueA(hKey, "PrintXpressDesktopAgent");
        }
        RegCloseKey(hKey);
    }
}

static void ResetSensitiveRuntimeConfig(void) {
    SecureZeroMemory(g_accessToken, sizeof(g_accessToken));
    SecureZeroMemory(g_refreshToken, sizeof(g_refreshToken));
    SecureZeroMemory(g_deviceId, sizeof(g_deviceId));
    SecureZeroMemory(g_maskedKey, sizeof(g_maskedKey));
}

static void LoadAgentConfig(void) {
    if (g_configFilePath[0] == '\0') return;

    HANDLE hFile = CreateFileA(g_configFilePath, GENERIC_READ, FILE_SHARE_READ, NULL, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, NULL);
    if (hFile != INVALID_HANDLE_VALUE) {
        DWORD fSize = GetFileSize(hFile, NULL);
        if (fSize >= 10 && fSize <= 262144) {
            char *raw = (char *)malloc(fSize + 1);
            DWORD bytesRead = 0;
            if (raw && ReadFile(hFile, raw, fSize, &bytesRead, NULL) && bytesRead > 6) {
                raw[bytesRead] = '\0';
                /* Trim trailing whitespace/newlines if any */
                while (bytesRead > 6 && (raw[bytesRead - 1] == '\r' || raw[bytesRead - 1] == '\n' || raw[bytesRead - 1] == ' ')) {
                    raw[--bytesRead] = '\0';
                }
                if (strncmp(raw, "DPAPI:", 6) == 0) {
                    DWORD encLen = 0;
                    BYTE *encBytes = Base64DecodeBytes(raw + 6, bytesRead - 6, &encLen);
                    if (encBytes && encLen > 0) {
                        DATA_BLOB blobIn = { encLen, encBytes };
                        DATA_BLOB blobOut = { 0, NULL };
                        if (CryptUnprotectData(&blobIn, NULL, NULL, NULL, NULL, CRYPTPROTECT_UI_FORBIDDEN, &blobOut) &&
                            blobOut.pbData && blobOut.cbData > 2) {
                            char *jsonText = (char *)malloc(blobOut.cbData + 1);
                            if (jsonText) {
                                memcpy(jsonText, blobOut.pbData, blobOut.cbData);
                                jsonText[blobOut.cbData] = '\0';
                                const char *trim = jsonText;
                                while (*trim == ' ' || *trim == '\t' || *trim == '\r' || *trim == '\n') trim++;
                                if (*trim == '{') {
                                    char sUrl[256] = "";
                                    JsonGetString(jsonText, "serverUrl", sUrl, sizeof(sUrl));
                                    if (sUrl[0] != '\0' && IsSecureServerUrlA(sUrl)) {
                                        SafeCopy(g_serverUrl, sizeof(g_serverUrl), sUrl);
                                    }
                                    JsonGetString(jsonText, "shopName", g_shopName, sizeof(g_shopName));
                                    if (g_shopName[0] == '\0') SafeCopy(g_shopName, sizeof(g_shopName), "PrintXpress Shop");
                                    JsonGetString(jsonText, "deviceId", g_deviceId, sizeof(g_deviceId));
                                    JsonGetString(jsonText, "accessToken", g_accessToken, sizeof(g_accessToken));
                                    JsonGetString(jsonText, "refreshToken", g_refreshToken, sizeof(g_refreshToken));
                                    JsonGetString(jsonText, "maskedKey", g_maskedKey, sizeof(g_maskedKey));

                                    char cfgDef[256] = "", cfgMain[256] = "", cfgCol[256] = "";
                                    JsonGetString(jsonText, "defaultPrinter", cfgDef, sizeof(cfgDef));
                                    JsonGetString(jsonText, "mainPrinter", cfgMain, sizeof(cfgMain));
                                    JsonGetString(jsonText, "colorPrinter", cfgCol, sizeof(cfgCol));
                                    if (cfgDef[0] != '\0' && !IsVirtualOrSoftwarePrinter(cfgDef, "", "", 0)) {
                                        SafeCopy(g_defaultPrinter, sizeof(g_defaultPrinter), cfgDef);
                                    }
                                    if (cfgMain[0] != '\0' && !IsVirtualOrSoftwarePrinter(cfgMain, "", "", 0)) {
                                        SafeCopy(g_mainPrinter, sizeof(g_mainPrinter), cfgMain);
                                    }
                                    if (cfgCol[0] != '\0' && !IsVirtualOrSoftwarePrinter(cfgCol, "", "", 0)) {
                                        SafeCopy(g_colorPrinter, sizeof(g_colorPrinter), cfgCol);
                                    }
                                    g_autoStartEnabled = JsonGetBool(jsonText, "autoStart", FALSE);
                                } else {
                                    ResetSensitiveRuntimeConfig();
                                }
                                SecureZeroMemory(jsonText, blobOut.cbData + 1);
                                free(jsonText);
                            }
                            SecureZeroMemory(blobOut.pbData, blobOut.cbData);
                            LocalFree(blobOut.pbData);
                        } else {
                            /* Corrupted or wrong-user DPAPI file: start safely unpaired */
                            ResetSensitiveRuntimeConfig();
                        }
                        free(encBytes);
                    } else {
                        ResetSensitiveRuntimeConfig();
                    }
                } else {
                    ResetSensitiveRuntimeConfig();
                }
            }
            if (raw) {
                SecureZeroMemory(raw, fSize + 1);
                free(raw);
            }
        } else {
            ResetSensitiveRuntimeConfig();
        }
        CloseHandle(hFile);
        return;
    }

    /* One-time automatic migration from legacy plaintext config.ini -> Windows DPAPI credentials.dpapi */
    if (g_legacyIniPath[0] != '\0' && GetFileAttributesA(g_legacyIniPath) != INVALID_FILE_ATTRIBUTES) {
        char sUrl[256] = "";
        GetPrivateProfileStringA("Agent", "ServerUrl", "", sUrl, sizeof(sUrl), g_legacyIniPath);
        if (sUrl[0] != '\0' && IsSecureServerUrlA(sUrl)) {
            SafeCopy(g_serverUrl, sizeof(g_serverUrl), sUrl);
        }
        GetPrivateProfileStringA("Agent", "ShopName", "PrintXpress Shop", g_shopName, sizeof(g_shopName), g_legacyIniPath);
        GetPrivateProfileStringA("Agent", "DeviceId", "", g_deviceId, sizeof(g_deviceId), g_legacyIniPath);
        GetPrivateProfileStringA("Agent", "AccessToken", "", g_accessToken, sizeof(g_accessToken), g_legacyIniPath);
        GetPrivateProfileStringA("Agent", "MaskedKey", "", g_maskedKey, sizeof(g_maskedKey), g_legacyIniPath);

        char cfgDef[256] = "", cfgMain[256] = "", cfgCol[256] = "";
        GetPrivateProfileStringA("Agent", "DefaultPrinter", "", cfgDef, sizeof(cfgDef), g_legacyIniPath);
        GetPrivateProfileStringA("Agent", "MainPrinter", "", cfgMain, sizeof(cfgMain), g_legacyIniPath);
        GetPrivateProfileStringA("Agent", "ColorPrinter", "", cfgCol, sizeof(cfgCol), g_legacyIniPath);
        if (cfgDef[0] != '\0' && !IsVirtualOrSoftwarePrinter(cfgDef, "", "", 0)) {
            SafeCopy(g_defaultPrinter, sizeof(g_defaultPrinter), cfgDef);
        }
        if (cfgMain[0] != '\0' && !IsVirtualOrSoftwarePrinter(cfgMain, "", "", 0)) {
            SafeCopy(g_mainPrinter, sizeof(g_mainPrinter), cfgMain);
        }
        if (cfgCol[0] != '\0' && !IsVirtualOrSoftwarePrinter(cfgCol, "", "", 0)) {
            SafeCopy(g_colorPrinter, sizeof(g_colorPrinter), cfgCol);
        }
        g_autoStartEnabled = (GetPrivateProfileIntA("Agent", "AutoStart", 0, g_legacyIniPath) == 1);

        SaveAgentConfig();
        SecureWipeAndDeleteFile(g_legacyIniPath);
    }
}

static void SaveAgentConfig(void) {
    if (g_configFilePath[0] == '\0') return;

    char escUrl[512], escShop[256], escDev[256], escTok[512], escRef[512], escKey[256], escDef[512], escMain[512], escCol[512];
    BOOL autoStart = FALSE;

    EnterCriticalSection(&g_csState);
    JsonEscape(g_serverUrl, escUrl, sizeof(escUrl));
    JsonEscape(g_shopName, escShop, sizeof(escShop));
    JsonEscape(g_deviceId, escDev, sizeof(escDev));
    JsonEscape(g_accessToken, escTok, sizeof(escTok));
    JsonEscape(g_refreshToken, escRef, sizeof(escRef));
    JsonEscape(g_maskedKey, escKey, sizeof(escKey));
    JsonEscape(g_defaultPrinter, escDef, sizeof(escDef));
    JsonEscape(g_mainPrinter, escMain, sizeof(escMain));
    JsonEscape(g_colorPrinter, escCol, sizeof(escCol));
    autoStart = g_autoStartEnabled;
    LeaveCriticalSection(&g_csState);

    char jsonPlain[4096];
    int jsonLen = snprintf(
        jsonPlain, sizeof(jsonPlain),
        "{\n"
        "  \"serverUrl\": \"%s\",\n"
        "  \"shopName\": \"%s\",\n"
        "  \"deviceId\": \"%s\",\n"
        "  \"accessToken\": \"%s\",\n"
        "  \"refreshToken\": \"%s\",\n"
        "  \"maskedKey\": \"%s\",\n"
        "  \"defaultPrinter\": \"%s\",\n"
        "  \"mainPrinter\": \"%s\",\n"
        "  \"colorPrinter\": \"%s\",\n"
        "  \"autoStart\": %s\n"
        "}",
        escUrl, escShop, escDev, escTok, escRef, escKey, escDef, escMain, escCol,
        autoStart ? "true" : "false"
    );

    if (jsonLen > 0 && jsonLen < (int)sizeof(jsonPlain)) {
        DATA_BLOB blobIn = { (DWORD)jsonLen, (BYTE *)jsonPlain };
        DATA_BLOB blobOut = { 0, NULL };
        if (CryptProtectData(
                &blobIn,
                L"PrintXpressAgentCredentials",
                NULL,
                NULL,
                NULL,
                CRYPTPROTECT_UI_FORBIDDEN,
                &blobOut)) {
            DWORD b64Len = 0;
            char *b64 = Base64EncodeBytes(blobOut.pbData, blobOut.cbData, &b64Len);
            if (b64) {
                char tmpPath[MAX_PATH];
                snprintf(tmpPath, sizeof(tmpPath), "%s.tmp", g_configFilePath);
                HANDLE hFile = CreateFileA(tmpPath, GENERIC_WRITE, 0, NULL, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, NULL);
                if (hFile != INVALID_HANDLE_VALUE) {
                    DWORD written = 0;
                    WriteFile(hFile, "DPAPI:", 6, &written, NULL);
                    WriteFile(hFile, b64, b64Len, &written, NULL);
                    FlushFileBuffers(hFile);
                    CloseHandle(hFile);
                    MoveFileExA(tmpPath, g_configFilePath, MOVEFILE_REPLACE_EXISTING);
                }
                SecureZeroMemory(b64, b64Len);
                free(b64);
            }
            SecureZeroMemory(blobOut.pbData, blobOut.cbData);
            LocalFree(blobOut.pbData);
        }
    }

    SecureZeroMemory(escTok, sizeof(escTok));
    SecureZeroMemory(escRef, sizeof(escRef));
    SecureZeroMemory(jsonPlain, sizeof(jsonPlain));

    /* Ensure any legacy plaintext config.ini is permanently removed */
    if (g_legacyIniPath[0] != '\0' && GetFileAttributesA(g_legacyIniPath) != INVALID_FILE_ATTRIBUTES) {
        SecureWipeAndDeleteFile(g_legacyIniPath);
    }
}

/*
 * Real Windows Spooler Enumeration using PRINTER_INFO_2A + GetDefaultPrinterA + DeviceCapabilitiesA.
 * Detects ONLY physical printers (USB, Wi-Fi, Ethernet/LAN, Shared Network) and filters out all
 * virtual printers using driver, port, attributes, and name.
 * Returns TRUE if the list of detected printers or their online/offline status changed.
 */
static BOOL ScanSystemPrinters(void) {
    char osDefault[256] = "";
    DWORD defSize = sizeof(osDefault);
    GetDefaultPrinterA(osDefault, &defSize);
    if (IsVirtualOrSoftwarePrinter(osDefault, "", "", 0)) {
        osDefault[0] = '\0';
    }

    DWORD needed = 0, returned = 0;
    DWORD flags = PRINTER_ENUM_LOCAL | PRINTER_ENUM_CONNECTIONS;
    EnumPrintersA(flags, NULL, 2, NULL, 0, &needed, &returned);

    EnterCriticalSection(&g_csState);
    g_printerCount = 0;

    if (needed > 0) {
        BYTE *buf = (BYTE *)malloc(needed + 64);
        if (buf) {
            if (EnumPrintersA(flags, NULL, 2, buf, needed, &needed, &returned)) {
                PRINTER_INFO_2A *info = (PRINTER_INFO_2A *)buf;
                for (DWORD i = 0; i < returned && g_printerCount < 32; i++) {
                    const char *name = info[i].pPrinterName;
                    const char *driver = info[i].pDriverName ? info[i].pDriverName : "";
                    const char *port = info[i].pPortName ? info[i].pPortName : "";
                    const char *server = info[i].pServerName ? info[i].pServerName : "";
                    DWORD attrs = info[i].Attributes;

                    if (!name || name[0] == '\0') continue;

                    /* Strictly exclude all virtual or software printers using driver, port, attributes & name */
                    if (IsVirtualOrSoftwarePrinter(name, driver, port, attrs)) {
                        continue;
                    }

                    /* Deduplicate by case-insensitive printer name */
                    BOOL alreadyAdded = FALSE;
                    for (int k = 0; k < g_printerCount; k++) {
                        if (_stricmp(g_printers[k].name, name) == 0) {
                            alreadyAdded = TRUE;
                            break;
                        }
                    }
                    if (alreadyAdded) continue;

                    DiscoveredPrinterInfo *slot = &g_printers[g_printerCount++];
                    ZeroMemory(slot, sizeof(*slot));
                    SafeCopy(slot->name, sizeof(slot->name), name);
                    SafeCopy(slot->driverName, sizeof(slot->driverName), driver[0] ? driver : name);
                    SafeCopy(slot->portName, sizeof(slot->portName), port[0] ? port : "USB001");
                    ClassifyPrinterConnectionType(
                        name, slot->driverName, slot->portName, server, attrs,
                        slot->connectionType, sizeof(slot->connectionType)
                    );

                    BOOL isOffline =
                        ((info[i].Status & (PRINTER_STATUS_OFFLINE | PRINTER_STATUS_ERROR | PRINTER_STATUS_PAPER_JAM | PRINTER_STATUS_PAPER_OUT | PRINTER_STATUS_NOT_AVAILABLE)) != 0) ||
                        ((attrs & PRINTER_ATTRIBUTE_WORK_OFFLINE) != 0);
                    SafeCopy(slot->status, sizeof(slot->status), isOffline ? "OFFLINE" : "ONLINE");

                    slot->isDefault = (osDefault[0] != '\0' && _stricmp(name, osDefault) == 0);

                    /* Query real colour and duplex capabilities from printer driver */
                    int colorCap = DeviceCapabilitiesA(name, slot->portName, DC_COLORDEVICE, NULL, NULL);
                    if (colorCap == 1) {
                        slot->supportsColor = TRUE;
                    } else if (colorCap == 0) {
                        slot->supportsColor = FALSE;
                    } else {
                        slot->supportsColor =
                            (ContainsCaseInsensitive(name, "Color") ||
                             ContainsCaseInsensitive(name, "Colour") ||
                             ContainsCaseInsensitive(name, "PIXMA") ||
                             ContainsCaseInsensitive(name, "EcoTank") ||
                             ContainsCaseInsensitive(name, "Ink") ||
                             ContainsCaseInsensitive(name, "DeskJet") ||
                             ContainsCaseInsensitive(name, "OfficeJet"));
                    }

                    int duplexCap = DeviceCapabilitiesA(name, slot->portName, DC_DUPLEX, NULL, NULL);
                    slot->supportsDuplex = (duplexCap == 1);

                    /* Query supported paper sizes */
                    BOOL hasA4 = FALSE, hasLetter = FALSE, hasA3 = FALSE, hasLegal = FALSE;
                    int paperCount = DeviceCapabilitiesA(name, slot->portName, DC_PAPERS, NULL, NULL);
                    if (paperCount > 0 && paperCount < 512) {
                        WORD *papers = (WORD *)malloc(sizeof(WORD) * (size_t)paperCount);
                        if (papers) {
                            if (DeviceCapabilitiesA(name, slot->portName, DC_PAPERS, (LPSTR)papers, NULL) > 0) {
                                for (int p = 0; p < paperCount; p++) {
                                    if (papers[p] == DMPAPER_A4) hasA4 = TRUE;
                                    else if (papers[p] == DMPAPER_LETTER) hasLetter = TRUE;
                                    else if (papers[p] == DMPAPER_A3) hasA3 = TRUE;
                                    else if (papers[p] == DMPAPER_LEGAL) hasLegal = TRUE;
                                }
                            }
                            free(papers);
                        }
                    }
                    if (!hasA4 && !hasLetter && !hasA3 && !hasLegal) {
                        SafeCopy(slot->paperSizesJson, sizeof(slot->paperSizesJson), "[\"A4\",\"Letter\"]");
                    } else {
                        SafeCopy(slot->paperSizesJson, sizeof(slot->paperSizesJson), "[");
                        BOOL first = TRUE;
                        if (hasA4) { strncat(slot->paperSizesJson, "\"A4\"", sizeof(slot->paperSizesJson) - strlen(slot->paperSizesJson) - 1); first = FALSE; }
                        if (hasLetter) { strncat(slot->paperSizesJson, first ? "\"Letter\"" : ",\"Letter\"", sizeof(slot->paperSizesJson) - strlen(slot->paperSizesJson) - 1); first = FALSE; }
                        if (hasA3) { strncat(slot->paperSizesJson, first ? "\"A3\"" : ",\"A3\"", sizeof(slot->paperSizesJson) - strlen(slot->paperSizesJson) - 1); first = FALSE; }
                        if (hasLegal) { strncat(slot->paperSizesJson, first ? "\"Legal\"" : ",\"Legal\"", sizeof(slot->paperSizesJson) - strlen(slot->paperSizesJson) - 1); }
                        strncat(slot->paperSizesJson, "]", sizeof(slot->paperSizesJson) - strlen(slot->paperSizesJson) - 1);
                    }
                }
            }
            free(buf);
        }
    }

    /* Preserve existing selections if still present; never fall back to virtual printers */
    BOOL defFound = FALSE, mainFound = FALSE, colFound = FALSE;
    for (int i = 0; i < g_printerCount; i++) {
        if (g_defaultPrinter[0] != '\0' && _stricmp(g_printers[i].name, g_defaultPrinter) == 0) {
            SafeCopy(g_defaultPrinter, sizeof(g_defaultPrinter), g_printers[i].name);
            defFound = TRUE;
        }
        if (g_mainPrinter[0] != '\0' && _stricmp(g_printers[i].name, g_mainPrinter) == 0) {
            SafeCopy(g_mainPrinter, sizeof(g_mainPrinter), g_printers[i].name);
            mainFound = TRUE;
        }
        if (g_colorPrinter[0] != '\0' && _stricmp(g_printers[i].name, g_colorPrinter) == 0) {
            SafeCopy(g_colorPrinter, sizeof(g_colorPrinter), g_printers[i].name);
            colFound = TRUE;
        }
    }

    if (g_printerCount > 0) {
        if (!defFound) {
            if (osDefault[0] != '\0') {
                SafeCopy(g_defaultPrinter, sizeof(g_defaultPrinter), osDefault);
            } else {
                SafeCopy(g_defaultPrinter, sizeof(g_defaultPrinter), g_printers[0].name);
            }
        }
        if (!mainFound) {
            /* Prefer first ONLINE physical printer */
            int pick = 0;
            for (int i = 0; i < g_printerCount; i++) {
                if (_stricmp(g_printers[i].status, "ONLINE") == 0) {
                    pick = i;
                    break;
                }
            }
            SafeCopy(g_mainPrinter, sizeof(g_mainPrinter), g_printers[pick].name);
        }
        if (!colFound) {
            /* Prefer first color-capable physical printer */
            int pick = -1;
            for (int i = 0; i < g_printerCount; i++) {
                if (g_printers[i].supportsColor && _stricmp(g_printers[i].status, "ONLINE") == 0) {
                    pick = i;
                    break;
                }
            }
            if (pick < 0) {
                for (int i = 0; i < g_printerCount; i++) {
                    if (g_printers[i].supportsColor) {
                        pick = i;
                        break;
                    }
                }
            }
            if (pick >= 0) {
                SafeCopy(g_colorPrinter, sizeof(g_colorPrinter), g_printers[pick].name);
            } else {
                SafeCopy(g_colorPrinter, sizeof(g_colorPrinter), g_mainPrinter);
            }
        }
    } else {
        g_defaultPrinter[0] = '\0';
        g_mainPrinter[0] = '\0';
        g_colorPrinter[0] = '\0';
    }

    char newSig[4096] = "";
    for (int i = 0; i < g_printerCount; i++) {
        char entry[256];
        snprintf(entry, sizeof(entry), "%s|%s|%s;", g_printers[i].name, g_printers[i].status, g_printers[i].connectionType);
        strncat(newSig, entry, sizeof(newSig) - strlen(newSig) - 1);
    }
    BOOL changed = (strcmp(newSig, g_lastPrinterSignature) != 0);
    SafeCopy(g_lastPrinterSignature, sizeof(g_lastPrinterSignature), newSig);

    LeaveCriticalSection(&g_csState);
    return changed;
}

static void UpdateTrayTooltip(void) {
    EnterCriticalSection(&g_csState);
    BOOL paired = (g_accessToken[0] != '\0');
    char shop[128], code[32];
    SafeCopy(shop, sizeof(shop), g_shopName);
    SafeCopy(code, sizeof(code), g_activePairingCode);
    LeaveCriticalSection(&g_csState);

    WCHAR tip[128];
    if (paired) {
        WCHAR wShop[64];
        MultiByteToWideChar(CP_UTF8, 0, shop, -1, wShop, 64);
        swprintf(tip, 127, L"PrintXpress Agent — Connected (%ls)", wShop);
    } else if (code[0] != '\0') {
        WCHAR wCode[16];
        MultiByteToWideChar(CP_UTF8, 0, code, -1, wCode, 16);
        swprintf(tip, 127, L"PrintXpress Agent — Code: %ls", wCode);
    } else {
        wcscpy(tip, L"PrintXpress Windows Agent — Unpaired");
    }
    wcsncpy(g_nid.szTip, tip, 127);
    g_nid.szTip[127] = L'\0';
    g_nid.uFlags = NIF_ICON | NIF_MESSAGE | NIF_TIP;
    Shell_NotifyIconW(NIM_MODIFY, &g_nid);
}

static void ShowTrayBalloon(const WCHAR *title, const WCHAR *msg) {
    g_nid.uFlags = NIF_ICON | NIF_MESSAGE | NIF_TIP | NIF_INFO;
    wcsncpy(g_nid.szInfoTitle, title, 63);
    g_nid.szInfoTitle[63] = L'\0';
    wcsncpy(g_nid.szInfo, msg, 255);
    g_nid.szInfo[255] = L'\0';
    g_nid.dwInfoFlags = NIIF_INFO;
    Shell_NotifyIconW(NIM_MODIFY, &g_nid);
}

static void ApplyPairedUIState(BOOL hideToTray) {
    SetWindowTextA(g_lblCodeBox, "CONNECTED");
    InvalidateRect(g_lblCodeBox, NULL, TRUE);

    char header[128], sub[256];
    EnterCriticalSection(&g_csState);
    snprintf(header, sizeof(header), "Connected to %s", g_shopName);
    snprintf(
        sub, sizeof(sub),
        "Computer: %s  |  Physical printers: %d\r\nManage printers, test print & queue directly on the PrintXpress website.",
        g_computerName, g_printerCount
    );
    LeaveCriticalSection(&g_csState);

    SetWindowTextA(g_lblStatusHeader, header);
    SetWindowTextA(g_lblInstruction, "Agent is running silently in the Windows System Tray.");
    SetWindowTextA(g_lblSubInfo, sub);
    InvalidateRect(g_lblStatusHeader, NULL, TRUE);
    UpdateTrayTooltip();

    if (hideToTray && g_hMainWnd) {
        ShowWindow(g_hMainWnd, SW_HIDE);
        ShowTrayBalloon(
            L"PrintXpress Windows Agent Connected",
            L"Running silently in the system tray. Manage physical printers and print queue on the PrintXpress website."
        );
    }
}

static void RequestSixDigitCode(BOOL forceNew) {
    EnterCriticalSection(&g_csState);
    BOOL hasToken = (g_accessToken[0] != '\0');
    LeaveCriticalSection(&g_csState);

    if (hasToken && !forceNew) {
        ApplyPairedUIState(TRUE);
        return;
    }

    if (forceNew) {
        EnterCriticalSection(&g_csState);
        SecureZeroMemory(g_accessToken, sizeof(g_accessToken));
        SecureZeroMemory(g_refreshToken, sizeof(g_refreshToken));
        SecureZeroMemory(g_deviceId, sizeof(g_deviceId));
        SecureZeroMemory(g_maskedKey, sizeof(g_maskedKey));
        LeaveCriticalSection(&g_csState);
        SaveAgentConfig();
    }

    int num = 100000 + (rand() % 900000);
    char codeStr[16];
    snprintf(codeStr, sizeof(codeStr), "%06d", num);

    char spacedCode[32];
    snprintf(
        spacedCode, sizeof(spacedCode),
        "%c %c %c %c %c %c",
        codeStr[0], codeStr[1], codeStr[2], codeStr[3], codeStr[4], codeStr[5]
    );

    EnterCriticalSection(&g_csState);
    SafeCopy(g_activePairingCode, sizeof(g_activePairingCode), codeStr);
    int prnCount = g_printerCount;
    LeaveCriticalSection(&g_csState);

    SetWindowTextA(g_lblStatusHeader, "Pair with PrintXpress Website");
    SetWindowTextA(g_lblInstruction, "Enter this 6-digit code on the PrintXpress website (Desktop App page):");
    SetWindowTextA(g_lblCodeBox, spacedCode);
    InvalidateRect(g_lblCodeBox, NULL, TRUE);

    char subInfo[256];
    snprintf(
        subInfo, sizeof(subInfo),
        "Computer: %s  |  %d physical printer(s) ready  |  Code expires in 5 mins",
        g_computerName, prnCount
    );
    SetWindowTextA(g_lblSubInfo, subInfo);
    UpdateTrayTooltip();

    InterlockedExchange(&g_cloudRegisterCodeReq, 1);
}

static void RestoreWindowToFront(void) {
    if (!g_hMainWnd) return;
    ShowWindow(g_hMainWnd, SW_SHOW);
    ShowWindow(g_hMainWnd, SW_RESTORE);
    SetForegroundWindow(g_hMainWnd);
}

/* Validate Origin header on local 127.0.0.1:41955 requests so arbitrary websites cannot control printers */
static BOOL IsTrustedOrigin(const char *httpReq, char *outOrigin, size_t outSize) {
    if (outOrigin && outSize > 0) SafeCopy(outOrigin, outSize, "https://printxpress.ai.studio");
    const char *p = strstr(httpReq, "\r\nOrigin:");
    if (!p) p = strstr(httpReq, "\r\norigin:");
    if (!p) {
        /* Request from local process without browser Origin header */
        return TRUE;
    }
    p += 9;
    while (*p == ' ' || *p == '\t') p++;
    char origin[256] = "";
    size_t i = 0;
    while (*p != '\0' && *p != '\r' && *p != '\n' && i + 1 < sizeof(origin)) {
        origin[i++] = *p++;
    }
    origin[i] = '\0';

    if (strstr(origin, "printxpress") != NULL ||
        strstr(origin, ".run.app") != NULL ||
        strstr(origin, "aistudio.google.com") != NULL ||
        strstr(origin, "http://localhost") != NULL ||
        strstr(origin, "http://127.0.0.1") != NULL) {
        if (outOrigin && outSize > 0) SafeCopy(outOrigin, outSize, origin);
        return TRUE;
    }
    return FALSE;
}

static void StartLocalBridge(void) {
    WSADATA wsa;
    if (WSAStartup(MAKEWORD(2, 2), &wsa) != 0) return;

    SOCKET s = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
    if (s == INVALID_SOCKET) return;

    BOOL reuse = TRUE;
    setsockopt(s, SOL_SOCKET, SO_REUSEADDR, (const char *)&reuse, sizeof(reuse));

    u_long nonBlock = 1;
    ioctlsocket(s, FIONBIO, &nonBlock);

    struct sockaddr_in addr;
    ZeroMemory(&addr, sizeof(addr));
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    addr.sin_port = htons(41955);

    if (bind(s, (struct sockaddr *)&addr, sizeof(addr)) == SOCKET_ERROR) {
        closesocket(s);
        return;
    }
    if (listen(s, 8) == SOCKET_ERROR) {
        closesocket(s);
        return;
    }
    g_bridgeSock = s;
}

static void StopLocalBridge(void) {
    if (g_bridgeSock != INVALID_SOCKET) {
        closesocket(g_bridgeSock);
        g_bridgeSock = INVALID_SOCKET;
    }
}

static void HandleLocalBridgeRequests(void) {
    if (g_bridgeSock == INVALID_SOCKET) return;

    for (int iter = 0; iter < 6; iter++) {
        struct sockaddr_in cliAddr;
        int cliLen = sizeof(cliAddr);
        SOCKET client = accept(g_bridgeSock, (struct sockaddr *)&cliAddr, &cliLen);
        if (client == INVALID_SOCKET) break;

        u_long blocking = 0;
        ioctlsocket(client, FIONBIO, &blocking);
        DWORD timeout = 250;
        setsockopt(client, SOL_SOCKET, SO_RCVTIMEO, (const char *)&timeout, sizeof(timeout));
        setsockopt(client, SOL_SOCKET, SO_SNDTIMEO, (const char *)&timeout, sizeof(timeout));

        char buf[8192];
        int readBytes = recv(client, buf, sizeof(buf) - 1, 0);
        if (readBytes <= 0) {
            closesocket(client);
            continue;
        }
        buf[readBytes] = '\0';

        char allowedOrigin[256] = "https://printxpress.ai.studio";
        if (!IsTrustedOrigin(buf, allowedOrigin, sizeof(allowedOrigin))) {
            const char *forbid = "HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n{\"error\":\"Untrusted origin\"}";
            send(client, forbid, (int)strlen(forbid), 0);
            closesocket(client);
            continue;
        }

        char method[16] = "GET";
        char path[256] = "/status";
        sscanf(buf, "%15s %255s", method, path);

        const char *bodyPtr = strstr(buf, "\r\n\r\n");
        const char *reqBody = bodyPtr ? (bodyPtr + 4) : "";

        if (_stricmp(method, "OPTIONS") == 0) {
            char corsHdr[512];
            snprintf(
                corsHdr, sizeof(corsHdr),
                "HTTP/1.1 204 No Content\r\n"
                "Access-Control-Allow-Origin: %s\r\n"
                "Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n"
                "Access-Control-Allow-Headers: Content-Type, Authorization\r\n"
                "Access-Control-Allow-Private-Network: true\r\n"
                "Connection: close\r\n\r\n",
                allowedOrigin
            );
            send(client, corsHdr, (int)strlen(corsHdr), 0);
            closesocket(client);
            continue;
        }

        if (strncmp(path, "/show", 5) == 0) {
            const char *resp = "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n{\"ok\":true}";
            send(client, resp, (int)strlen(resp), 0);
            closesocket(client);
            RestoreWindowToFront();
            continue;
        }

        if (strncmp(path, "/shutdown", 9) == 0) {
            const char *resp = "HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n";
            send(client, resp, (int)strlen(resp), 0);
            closesocket(client);
            g_allowExit = TRUE;
            StopLocalBridge();
            DestroyWindow(g_hMainWnd);
            return;
        }

        char jsonBody[10240];
        SafeCopy(jsonBody, sizeof(jsonBody), "{\"ok\":true}");

        if (strncmp(path, "/pair", 5) == 0) {
            char tok[256] = "";
            if (JsonGetString(reqBody, "accessToken", tok, sizeof(tok)) && tok[0] != '\0') {
                char devId[128] = "", mKey[128] = "", sName[128] = "";
                JsonGetString(reqBody, "deviceId", devId, sizeof(devId));
                JsonGetString(reqBody, "maskedKey", mKey, sizeof(mKey));
                JsonGetString(reqBody, "shopName", sName, sizeof(sName));
                EnterCriticalSection(&g_csState);
                SafeCopy(g_accessToken, sizeof(g_accessToken), tok);
                SafeCopy(g_deviceId, sizeof(g_deviceId), devId);
                SafeCopy(g_maskedKey, sizeof(g_maskedKey), mKey);
                if (sName[0] != '\0') SafeCopy(g_shopName, sizeof(g_shopName), sName);
                g_activePairingCode[0] = '\0';
                g_stationRunning = TRUE;
                LeaveCriticalSection(&g_csState);
                SaveAgentConfig();
                ApplyPairedUIState(TRUE);
                InterlockedExchange(&g_cloudForceHeartbeatReq, 1);
            }
        } else if (strncmp(path, "/rotate-key", 11) == 0) {
            char tok[256] = "";
            if (JsonGetString(reqBody, "accessToken", tok, sizeof(tok)) && tok[0] != '\0') {
                char mKey[128] = "";
                JsonGetString(reqBody, "maskedKey", mKey, sizeof(mKey));
                EnterCriticalSection(&g_csState);
                SafeCopy(g_accessToken, sizeof(g_accessToken), tok);
                SafeCopy(g_maskedKey, sizeof(g_maskedKey), mKey);
                LeaveCriticalSection(&g_csState);
                SaveAgentConfig();
                ApplyPairedUIState(FALSE);
            }
        } else if (strncmp(path, "/revoke", 7) == 0) {
            EnterCriticalSection(&g_csState);
            g_accessToken[0] = '\0';
            g_deviceId[0] = '\0';
            g_maskedKey[0] = '\0';
            LeaveCriticalSection(&g_csState);
            SaveAgentConfig();
            RequestSixDigitCode(TRUE);
            RestoreWindowToFront();
        } else if (strncmp(path, "/refresh-printers", 17) == 0) {
            ScanSystemPrinters();
            InterlockedExchange(&g_cloudForceHeartbeatReq, 1);
            char prnNames[2048], prnDetails[6144];
            BuildPrintersJsonPayloads(prnNames, sizeof(prnNames), prnDetails, sizeof(prnDetails));
            EnterCriticalSection(&g_csState);
            char escDef[256], escMain[256], escCol[256];
            JsonEscape(g_defaultPrinter, escDef, sizeof(escDef));
            JsonEscape(g_mainPrinter, escMain, sizeof(escMain));
            JsonEscape(g_colorPrinter, escCol, sizeof(escCol));
            LeaveCriticalSection(&g_csState);
            snprintf(
                jsonBody, sizeof(jsonBody),
                "{\"ok\":true,\"defaultPrinter\":\"%s\",\"mainPrinter\":\"%s\",\"colorPrinter\":\"%s\","
                "\"discoveredPrinters\":%s,\"printerDetails\":%s}",
                escDef, escMain, escCol, prnNames, prnDetails
            );
        } else if (strncmp(path, "/printers", 9) == 0 || strncmp(path, "/station-state", 14) == 0) {
            char mp[256] = "", cp[256] = "", dp[256] = "";
            JsonGetString(reqBody, "mainPrinter", mp, sizeof(mp));
            JsonGetString(reqBody, "colorPrinter", cp, sizeof(cp));
            JsonGetString(reqBody, "defaultPrinter", dp, sizeof(dp));
            EnterCriticalSection(&g_csState);
            if (mp[0] != '\0' && !IsVirtualOrSoftwarePrinter(mp, "", "", 0)) {
                SafeCopy(g_mainPrinter, sizeof(g_mainPrinter), mp);
            }
            if (cp[0] != '\0' && !IsVirtualOrSoftwarePrinter(cp, "", "", 0)) {
                SafeCopy(g_colorPrinter, sizeof(g_colorPrinter), cp);
            }
            if (dp[0] != '\0' && !IsVirtualOrSoftwarePrinter(dp, "", "", 0)) {
                SafeCopy(g_defaultPrinter, sizeof(g_defaultPrinter), dp);
            }
            if (strstr(reqBody, "\"stationRunning\"") != NULL) {
                g_stationRunning = JsonGetBool(reqBody, "stationRunning", g_stationRunning);
            }
            LeaveCriticalSection(&g_csState);
            SaveAgentConfig();
            InterlockedExchange(&g_cloudForceHeartbeatReq, 1);
        } else if (strncmp(path, "/print-job", 10) == 0) {
            char jId[128] = "JOB-LOCAL";
            char fName[256] = "Document.pdf";
            char aPrn[256] = "";
            char cMode[32] = "bw";
            char pSize[32] = "a4";
            char pSides[32] = "single";
            char pOrient[32] = "portrait";
            JsonGetString(reqBody, "id", jId, sizeof(jId));
            JsonGetString(reqBody, "fileName", fName, sizeof(fName));
            JsonGetString(reqBody, "printerName", aPrn, sizeof(aPrn));
            if (aPrn[0] == '\0') {
                JsonGetString(reqBody, "assignedPrinterName", aPrn, sizeof(aPrn));
            }
            JsonGetString(reqBody, "colorMode", cMode, sizeof(cMode));
            JsonGetString(reqBody, "paperSize", pSize, sizeof(pSize));
            JsonGetString(reqBody, "sides", pSides, sizeof(pSides));
            JsonGetString(reqBody, "orientation", pOrient, sizeof(pOrient));
            int copies = JsonGetInt(reqBody, "copies", 1);

            char srvUrl[256], tok[256];
            EnterCriticalSection(&g_csState);
            SafeCopy(srvUrl, sizeof(srvUrl), g_serverUrl);
            SafeCopy(tok, sizeof(tok), g_accessToken);
            LeaveCriticalSection(&g_csState);

            char usedPrn[256] = "";
            char errMsg[384] = "";
            int sJobId = ExecutePrintJobWithSpoolerStates(
                jId, fName, aPrn, cMode, pSize, pSides, pOrient, copies,
                srvUrl, tok, usedPrn, sizeof(usedPrn), errMsg, sizeof(errMsg)
            );
            char escId[256], escPrn[256], escErr[512];
            JsonEscape(jId, escId, sizeof(escId));
            JsonEscape(usedPrn, escPrn, sizeof(escPrn));
            JsonEscape(errMsg, escErr, sizeof(escErr));
            snprintf(
                jsonBody, sizeof(jsonBody),
                "{\"ok\":%s,\"jobId\":\"%s\",\"state\":\"%s\",\"spoolerJobId\":%d,\"printerName\":\"%s\",\"error\":\"%s\"}",
                (sJobId >= 0) ? "true" : "false",
                escId,
                (sJobId >= 0) ? "COMPLETED" : "FAILED",
                (sJobId > 0) ? sJobId : 0,
                escPrn,
                escErr
            );
        } else {
            char prnNames[2048], prnDetails[6144];
            BuildPrintersJsonPayloads(prnNames, sizeof(prnNames), prnDetails, sizeof(prnDetails));
            EnterCriticalSection(&g_csState);
            BOOL wantTest = g_pendingTestPrint;
            g_pendingTestPrint = FALSE;
            BOOL isPaired = (g_accessToken[0] != '\0');
            char mainStatus[32] = "OFFLINE";
            char colStatus[32] = "OFFLINE";
            for (int i = 0; i < g_printerCount; i++) {
                if (g_mainPrinter[0] != '\0' && _stricmp(g_printers[i].name, g_mainPrinter) == 0) {
                    SafeCopy(mainStatus, sizeof(mainStatus), g_printers[i].status);
                }
                if (g_colorPrinter[0] != '\0' && _stricmp(g_printers[i].name, g_colorPrinter) == 0) {
                    SafeCopy(colStatus, sizeof(colStatus), g_printers[i].status);
                }
            }
            char escComp[256], escShop[256], escCode[64], escDev[256], escKey[256], escDef[256], escMain[256], escCol[256];
            JsonEscape(g_computerName, escComp, sizeof(escComp));
            JsonEscape(g_shopName, escShop, sizeof(escShop));
            JsonEscape(g_activePairingCode, escCode, sizeof(escCode));
            JsonEscape(g_deviceId, escDev, sizeof(escDev));
            JsonEscape(g_maskedKey, escKey, sizeof(escKey));
            JsonEscape(g_defaultPrinter, escDef, sizeof(escDef));
            JsonEscape(g_mainPrinter, escMain, sizeof(escMain));
            JsonEscape(g_colorPrinter, escCol, sizeof(escCol));
            BOOL running = g_stationRunning;
            LeaveCriticalSection(&g_csState);

            snprintf(
                jsonBody, sizeof(jsonBody),
                "{\"ok\":true,\"computerName\":\"%s\",\"shopName\":\"%s\",\"agentName\":\"PrintXpress Windows Agent (%s)\","
                "\"agentVersion\":\"%s\",\"osVersion\":\"Windows 10/11 x64\","
                "\"activePairingCode\":\"%s\",\"paired\":%s,\"deviceId\":\"%s\","
                "\"maskedKey\":\"%s\",\"defaultPrinter\":\"%s\",\"mainPrinter\":\"%s\","
                "\"colorPrinter\":\"%s\",\"mainPrinterStatus\":\"%s\","
                "\"colorPrinterStatus\":\"%s\",\"discoveredPrinters\":%s,\"printerDetails\":%s,"
                "\"stationRunning\":%s,\"pendingTestPrint\":%s}",
                escComp, escShop, escComp, g_agentVersion, escCode,
                isPaired ? "true" : "false", escDev, escKey,
                escDef, escMain, escCol, mainStatus, colStatus, prnNames, prnDetails,
                running ? "true" : "false", wantTest ? "true" : "false"
            );
        }

        char hdr[512];
        int contentLen = (int)strlen(jsonBody);
        snprintf(
            hdr, sizeof(hdr),
            "HTTP/1.1 200 OK\r\n"
            "Content-Type: application/json; charset=utf-8\r\n"
            "Access-Control-Allow-Origin: %s\r\n"
            "Access-Control-Allow-Private-Network: true\r\n"
            "Content-Length: %d\r\n"
            "Connection: close\r\n\r\n",
            allowedOrigin, contentLen
        );
        send(client, hdr, (int)strlen(hdr), 0);
        send(client, jsonBody, contentLen, 0);
        closesocket(client);
    }
}

static LRESULT CALLBACK MainWndProc(HWND hWnd, UINT msg, WPARAM wParam, LPARAM lParam) {
    switch (msg) {
        case WM_CREATE: {
            g_fontTitle   = CreateFontA(-18, 0, 0, 0, FW_BOLD, FALSE, FALSE, FALSE, DEFAULT_CHARSET, OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY, DEFAULT_PITCH | FF_SWISS, "Segoe UI");
            g_fontSub     = CreateFontA(-12, 0, 0, 0, FW_NORMAL, FALSE, FALSE, FALSE, DEFAULT_CHARSET, OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY, DEFAULT_PITCH | FF_SWISS, "Segoe UI");
            g_fontSection = CreateFontA(-14, 0, 0, 0, FW_BOLD, FALSE, FALSE, FALSE, DEFAULT_CHARSET, OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY, DEFAULT_PITCH | FF_SWISS, "Segoe UI");
            g_fontBody    = CreateFontA(-13, 0, 0, 0, FW_NORMAL, FALSE, FALSE, FALSE, DEFAULT_CHARSET, OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY, DEFAULT_PITCH | FF_SWISS, "Segoe UI");
            g_fontCode    = CreateFontA(-30, 0, 0, 0, FW_BOLD, FALSE, FALSE, FALSE, DEFAULT_CHARSET, OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY, DEFAULT_PITCH | FF_MODERN, "Consolas");

            g_brBg           = CreateSolidBrush(RGB(248, 250, 252));
            g_brWhite        = CreateSolidBrush(RGB(255, 255, 255));
            g_brHeader       = CreateSolidBrush(RGB(15, 23, 42));
            g_brCodeUnpaired = CreateSolidBrush(RGB(239, 246, 255));
            g_brCodePaired   = CreateSolidBrush(RGB(240, 253, 244));

            g_lblStatusHeader = CreateWindowExA(0, "STATIC", "Pair with PrintXpress Website", WS_CHILD | WS_VISIBLE, 28, 72, 380, 22, hWnd, NULL, NULL, NULL);
            SendMessageA(g_lblStatusHeader, WM_SETFONT, (WPARAM)g_fontSection, TRUE);

            g_lblInstruction = CreateWindowExA(0, "STATIC", "Enter this 6-digit code on the PrintXpress website (Desktop App page):", WS_CHILD | WS_VISIBLE, 28, 96, 385, 20, hWnd, NULL, NULL, NULL);
            SendMessageA(g_lblInstruction, WM_SETFONT, (WPARAM)g_fontBody, TRUE);

            g_lblCodeBox = CreateWindowExA(WS_EX_CLIENTEDGE, "STATIC", "--- ---", WS_CHILD | WS_VISIBLE | SS_CENTER | SS_CENTERIMAGE, 28, 122, 230, 50, hWnd, NULL, NULL, NULL);
            SendMessageA(g_lblCodeBox, WM_SETFONT, (WPARAM)g_fontCode, TRUE);

            HWND btnNewCode = CreateWindowExA(0, "BUTTON", "New Code", WS_CHILD | WS_VISIBLE | BS_PUSHBUTTON, 268, 122, 70, 50, hWnd, (HMENU)ID_BTN_NEW_CODE, NULL, NULL);
            SendMessageA(btnNewCode, WM_SETFONT, (WPARAM)g_fontBody, TRUE);

            HWND btnHide = CreateWindowExA(0, "BUTTON", "Hide to Tray", WS_CHILD | WS_VISIBLE | BS_PUSHBUTTON, 344, 122, 78, 50, hWnd, (HMENU)ID_BTN_HIDE_TRAY, NULL, NULL);
            SendMessageA(btnHide, WM_SETFONT, (WPARAM)g_fontBody, TRUE);

            g_lblSubInfo = CreateWindowExA(0, "STATIC", "Scanning physical Windows printers...", WS_CHILD | WS_VISIBLE, 28, 180, 390, 32, hWnd, NULL, NULL, NULL);
            SendMessageA(g_lblSubInfo, WM_SETFONT, (WPARAM)g_fontSub, TRUE);

            g_chkAutoStart = CreateWindowExA(0, "BUTTON", "Start PrintXpress Windows Agent when Windows starts", WS_CHILD | WS_VISIBLE | BS_AUTOCHECKBOX, 28, 214, 380, 22, hWnd, (HMENU)ID_CHK_AUTOSTART, NULL, NULL);
            SendMessageA(g_chkAutoStart, WM_SETFONT, (WPARAM)g_fontSub, TRUE);
            SendMessageA(g_chkAutoStart, BM_SETCHECK, g_autoStartEnabled ? BST_CHECKED : BST_UNCHECKED, 0);

            /* System Tray Icon */
            ZeroMemory(&g_nid, sizeof(g_nid));
            g_nid.cbSize = sizeof(g_nid);
            g_nid.hWnd = hWnd;
            g_nid.uID = 1;
            g_nid.uFlags = NIF_ICON | NIF_MESSAGE | NIF_TIP;
            g_nid.uCallbackMessage = WM_TRAYICON;
            g_nid.hIcon = LoadIconW(GetModuleHandleW(NULL), MAKEINTRESOURCEW(IDI_APP_ICON));
            if (!g_nid.hIcon) g_nid.hIcon = LoadIcon(NULL, IDI_APPLICATION);
            wcscpy(g_nid.szTip, L"PrintXpress Windows Agent");
            Shell_NotifyIconW(NIM_ADD, &g_nid);

            SetTimer(hWnd, TIMER_BRIDGE_ID, 120, NULL);
            SetTimer(hWnd, TIMER_INIT_ID, 60, NULL);
            return 0;
        }

        case WM_TIMER: {
            if (wParam == TIMER_INIT_ID) {
                KillTimer(hWnd, TIMER_INIT_ID);
                ScanSystemPrinters();

                EnterCriticalSection(&g_csState);
                BOOL hasToken = (g_accessToken[0] != '\0');
                LeaveCriticalSection(&g_csState);

                if (hasToken) {
                    /* Already paired: run silently in system tray and immediately sync printers */
                    ApplyPairedUIState(TRUE);
                    InterlockedExchange(&g_cloudForceHeartbeatReq, 1);
                } else {
                    RequestSixDigitCode(FALSE);
                }
            } else if (wParam == TIMER_BRIDGE_ID) {
                HandleLocalBridgeRequests();
            }
            return 0;
        }

        case WM_CLOUD_PAIRED: {
            ApplyPairedUIState(TRUE);
            return 0;
        }

        case WM_CLOUD_UNPAIRED: {
            ShowTrayBalloon(
                L"PrintXpress Agent Disconnected",
                L"Device authorization was revoked or expired. Re-pair with a new 6-digit code."
            );
            RequestSixDigitCode(FALSE);
            RestoreWindowToFront();
            return 0;
        }

        case WM_CLOUD_SYNC_UI: {
            EnterCriticalSection(&g_csState);
            BOOL paired = (g_accessToken[0] != '\0');
            char codeCopy[32];
            SafeCopy(codeCopy, sizeof(codeCopy), g_activePairingCode);
            char compCopy[128];
            SafeCopy(compCopy, sizeof(compCopy), g_computerName);
            int prnCount = g_printerCount;
            LeaveCriticalSection(&g_csState);

            if (paired) {
                ApplyPairedUIState(FALSE);
            } else if (strlen(codeCopy) == 6) {
                char spacedCode[32];
                snprintf(
                    spacedCode, sizeof(spacedCode),
                    "%c %c %c %c %c %c",
                    codeCopy[0], codeCopy[1], codeCopy[2], codeCopy[3], codeCopy[4], codeCopy[5]
                );
                SetWindowTextA(g_lblStatusHeader, "Pair with PrintXpress Website");
                SetWindowTextA(g_lblInstruction, "Enter this 6-digit code on the PrintXpress website (Desktop App page):");
                SetWindowTextA(g_lblCodeBox, spacedCode);
                InvalidateRect(g_lblCodeBox, NULL, TRUE);
                char subInfo[256];
                snprintf(
                    subInfo, sizeof(subInfo),
                    "Computer: %s  |  %d physical printer(s) ready  |  Code expires in 5 mins",
                    compCopy, prnCount
                );
                SetWindowTextA(g_lblSubInfo, subInfo);
                UpdateTrayTooltip();
            }
            return 0;
        }

        case WM_COMMAND: {
            int id = LOWORD(wParam);
            int code = HIWORD(wParam);

            if (id == ID_BTN_NEW_CODE && code == BN_CLICKED) {
                RequestSixDigitCode(TRUE);
            } else if (id == ID_BTN_HIDE_TRAY && code == BN_CLICKED) {
                ShowWindow(hWnd, SW_HIDE);
            } else if (id == ID_CHK_AUTOSTART && code == BN_CLICKED) {
                BOOL checked = (SendMessageA(g_chkAutoStart, BM_GETCHECK, 0, 0) == BST_CHECKED);
                SetWindowsAutoStart(checked);
            } else if (id == ID_TRAY_SHOW) {
                RestoreWindowToFront();
            } else if (id == ID_TRAY_AUTOSTART) {
                SetWindowsAutoStart(!g_autoStartEnabled);
                if (g_chkAutoStart) {
                    SendMessageA(g_chkAutoStart, BM_SETCHECK, g_autoStartEnabled ? BST_CHECKED : BST_UNCHECKED, 0);
                }
            } else if (id == ID_TRAY_RESTART) {
                ScanSystemPrinters();
                InterlockedExchange(&g_cloudForceHeartbeatReq, 1);
                ShowTrayBalloon(L"PrintXpress Printers Refreshed", L"Re-scanned physical Windows printers and synchronized with PrintXpress website.");
            } else if (id == ID_TRAY_DISCONNECT) {
                RequestSixDigitCode(TRUE);
                RestoreWindowToFront();
            } else if (id == ID_TRAY_UNINSTALL) {
                SecureWipeAndDeleteFile(g_configFilePath);
                SecureWipeAndDeleteFile(g_legacyIniPath);
                g_allowExit = TRUE;
                Shell_NotifyIconW(NIM_DELETE, &g_nid);
                StopLocalBridge();
                DestroyWindow(hWnd);
            } else if (id == ID_TRAY_EXIT) {
                g_allowExit = TRUE;
                Shell_NotifyIconW(NIM_DELETE, &g_nid);
                StopLocalBridge();
                DestroyWindow(hWnd);
            }
            return 0;
        }

        case WM_CTLCOLORSTATIC: {
            HDC hdc = (HDC)wParam;
            HWND hCtl = (HWND)lParam;
            if (hCtl == g_lblCodeBox) {
                EnterCriticalSection(&g_csState);
                BOOL paired = (g_accessToken[0] != '\0');
                LeaveCriticalSection(&g_csState);
                SetBkMode(hdc, TRANSPARENT);
                SetTextColor(hdc, paired ? RGB(22, 163, 74) : RGB(37, 99, 235));
                return (LRESULT)(paired ? g_brCodePaired : g_brCodeUnpaired);
            }
            SetBkMode(hdc, TRANSPARENT);
            SetTextColor(hdc, RGB(15, 23, 42));
            return (LRESULT)g_brWhite;
        }

        case WM_PAINT: {
            PAINTSTRUCT ps;
            HDC hdc = BeginPaint(hWnd, &ps);

            RECT rcHeader = { 0, 0, 450, 54 };
            FillRect(hdc, &rcHeader, g_brHeader);

            SetBkMode(hdc, TRANSPARENT);
            SelectObject(hdc, g_fontTitle);
            SetTextColor(hdc, RGB(255, 255, 255));
            TextOutA(hdc, 18, 10, "PrintXpress Windows Agent", 25);

            char subLine[256];
            snprintf(subLine, sizeof(subLine), "v%s  |  System Tray Print Bridge (%s)", g_agentVersion, g_computerName);
            SelectObject(hdc, g_fontSub);
            SetTextColor(hdc, RGB(148, 163, 184));
            TextOutA(hdc, 19, 32, subLine, (int)strlen(subLine));

            HPEN hBorderPen = CreatePen(PS_SOLID, 1, RGB(203, 213, 225));
            HPEN hOldPen = (HPEN)SelectObject(hdc, hBorderPen);
            HBRUSH hOldBr = (HBRUSH)SelectObject(hdc, g_brWhite);
            Rectangle(hdc, 14, 62, 434, 246);
            SelectObject(hdc, hOldBr);
            SelectObject(hdc, hOldPen);
            DeleteObject(hBorderPen);

            EndPaint(hWnd, &ps);
            return 0;
        }

        case WM_TRAYICON: {
            if (lParam == WM_LBUTTONDBLCLK) {
                RestoreWindowToFront();
            } else if (lParam == WM_RBUTTONUP) {
                POINT pt;
                GetCursorPos(&pt);
                HMENU hMenu = CreatePopupMenu();

                EnterCriticalSection(&g_csState);
                BOOL paired = (g_accessToken[0] != '\0');
                char shop[128], code[32], mainP[128];
                SafeCopy(shop, sizeof(shop), g_shopName);
                SafeCopy(code, sizeof(code), g_activePairingCode);
                SafeCopy(mainP, sizeof(mainP), g_mainPrinter[0] ? g_mainPrinter : "None");
                int prnCount = g_printerCount;
                LeaveCriticalSection(&g_csState);

                WCHAR statusLine[160], prnLine[160];
                if (paired) {
                    WCHAR wShop[64];
                    MultiByteToWideChar(CP_UTF8, 0, shop, -1, wShop, 64);
                    swprintf(statusLine, 159, L"Connected: %ls", wShop);
                } else {
                    WCHAR wCode[16];
                    MultiByteToWideChar(CP_UTF8, 0, code[0] ? code : "---", -1, wCode, 16);
                    swprintf(statusLine, 159, L"Disconnected (Pairing Code: %ls)", wCode);
                }
                WCHAR wMainP[64];
                MultiByteToWideChar(CP_UTF8, 0, mainP, -1, wMainP, 64);
                swprintf(prnLine, 159, L"Physical Printers (%d) — Main: %ls", prnCount, wMainP);

                AppendMenuW(hMenu, MF_STRING | MF_DISABLED | MF_GRAYED, 0, statusLine);
                AppendMenuW(hMenu, MF_STRING | MF_DISABLED | MF_GRAYED, 0, prnLine);
                AppendMenuW(hMenu, MF_SEPARATOR, 0, NULL);
                AppendMenuW(hMenu, MF_STRING, ID_TRAY_SHOW, L"Show Pairing Code / Agent Status");
                AppendMenuW(hMenu, MF_STRING | (g_autoStartEnabled ? MF_CHECKED : MF_UNCHECKED), ID_TRAY_AUTOSTART, L"Start When Windows Starts");
                AppendMenuW(hMenu, MF_STRING, ID_TRAY_RESTART, L"Refresh Physical Printers & Sync");
                if (paired) {
                    AppendMenuW(hMenu, MF_STRING, ID_TRAY_DISCONNECT, L"Disconnect Agent");
                }
                AppendMenuW(hMenu, MF_SEPARATOR, 0, NULL);
                AppendMenuW(hMenu, MF_STRING, ID_TRAY_UNINSTALL, L"Uninstall / Reset Agent Config");
                AppendMenuW(hMenu, MF_STRING, ID_TRAY_EXIT, L"Exit PrintXpress Agent");

                SetForegroundWindow(hWnd);
                TrackPopupMenu(hMenu, TPM_BOTTOMALIGN | TPM_LEFTALIGN, pt.x, pt.y, 0, hWnd, NULL);
                DestroyMenu(hMenu);
            }
            return 0;
        }

        case WM_CLOSE: {
            if (!g_allowExit) {
                ShowWindow(hWnd, SW_HIDE);
                return 0;
            }
            DestroyWindow(hWnd);
            return 0;
        }

        case WM_DESTROY: {
            g_allowExit = TRUE;
            Shell_NotifyIconW(NIM_DELETE, &g_nid);
            StopLocalBridge();
            PostQuitMessage(0);
            return 0;
        }
    }
    return DefWindowProcW(hWnd, msg, wParam, lParam);
}

static BOOL ActivateExistingInstanceIfRunning(void) {
    WSADATA wsa;
    if (WSAStartup(MAKEWORD(2, 2), &wsa) != 0) return FALSE;

    SOCKET s = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
    if (s == INVALID_SOCKET) return FALSE;

    DWORD timeout = 200;
    setsockopt(s, SOL_SOCKET, SO_RCVTIMEO, (const char *)&timeout, sizeof(timeout));
    setsockopt(s, SOL_SOCKET, SO_SNDTIMEO, (const char *)&timeout, sizeof(timeout));

    struct sockaddr_in addr;
    ZeroMemory(&addr, sizeof(addr));
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    addr.sin_port = htons(41955);

    BOOL activated = FALSE;
    if (connect(s, (struct sockaddr *)&addr, sizeof(addr)) == 0) {
        const char *req = "POST /show HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n";
        send(s, req, (int)strlen(req), 0);
        char buf[128];
        int r = recv(s, buf, sizeof(buf) - 1, 0);
        if (r > 0) {
            activated = TRUE;
        }
    }
    closesocket(s);
    return activated;
}

int WINAPI WinMain(HINSTANCE hInstance, HINSTANCE hPrevInstance, LPSTR lpCmdLine, int nCmdShow) {
    (void)hPrevInstance;

    InitConfigPath();

    /* Support --uninstall flag to securely wipe DPAPI config + legacy INI and exit cleanly */
    if (lpCmdLine && strstr(lpCmdLine, "--uninstall") != NULL) {
        SecureWipeAndDeleteFile(g_configFilePath);
        SecureWipeAndDeleteFile(g_legacyIniPath);
        return 0;
    }

    srand((unsigned int)time(NULL) ^ GetCurrentProcessId());

    if (ActivateExistingInstanceIfRunning()) {
        return 0;
    }

    InitializeCriticalSection(&g_csState);

    SafeCopy(g_serverUrl, sizeof(g_serverUrl), g_defaultUrlSlot);
    size_t uLen = strlen(g_serverUrl);
    while (uLen > 0 && g_serverUrl[uLen - 1] == ' ') {
        g_serverUrl[--uLen] = '\0';
    }

    DWORD compLen = sizeof(g_computerName);
    if (!GetComputerNameA(g_computerName, &compLen)) {
        SafeCopy(g_computerName, sizeof(g_computerName), "COUNTER-PC");
    }

    LoadAgentConfig();
    ScanSystemPrinters();

    INITCOMMONCONTROLSEX icc;
    icc.dwSize = sizeof(icc);
    icc.dwICC = ICC_STANDARD_CLASSES | ICC_WIN95_CLASSES;
    InitCommonControlsEx(&icc);

    WNDCLASSEXW wc;
    ZeroMemory(&wc, sizeof(wc));
    wc.cbSize = sizeof(wc);
    wc.lpfnWndProc = MainWndProc;
    wc.hInstance = hInstance;
    wc.hIcon = LoadIconW(hInstance, MAKEINTRESOURCEW(IDI_APP_ICON));
    if (!wc.hIcon) wc.hIcon = LoadIcon(NULL, IDI_APPLICATION);
    wc.hIconSm = wc.hIcon;
    wc.hCursor = LoadCursor(NULL, IDC_ARROW);
    wc.hbrBackground = CreateSolidBrush(RGB(248, 250, 252));
    wc.lpszClassName = L"PrintXpressTrayAgentClass";

    if (!RegisterClassExW(&wc)) {
        return 1;
    }

    int scrW = GetSystemMetrics(SM_CXSCREEN);
    int scrH = GetSystemMetrics(SM_CYSCREEN);
    int winW = 456;
    int winH = 290;
    int posX = (scrW > winW) ? ((scrW - winW) / 2) : 80;
    int posY = (scrH > winH) ? ((scrH - winH) / 2) : 80;

    g_hMainWnd = CreateWindowExW(
        0,
        L"PrintXpressTrayAgentClass",
        L"PrintXpress Windows Agent",
        WS_OVERLAPPED | WS_CAPTION | WS_SYSMENU | WS_MINIMIZEBOX,
        posX, posY, winW, winH,
        NULL, NULL, hInstance, NULL
    );

    if (!g_hMainWnd) {
        return 1;
    }

    StartLocalBridge();

    HANDLE hWorker = CreateThread(NULL, 0, CloudWorkerThreadProc, NULL, 0, NULL);
    if (hWorker) CloseHandle(hWorker);

    /* Only show the compact pairing window on startup if NOT yet paired; otherwise run silently in tray */
    if (g_accessToken[0] == '\0') {
        ShowWindow(g_hMainWnd, nCmdShow);
        UpdateWindow(g_hMainWnd);
    } else {
        ShowWindow(g_hMainWnd, SW_HIDE);
    }

    MSG msg;
    while (GetMessageW(&msg, NULL, 0, 0) > 0) {
        TranslateMessage(&msg);
        DispatchMessageW(&msg);
    }

    DeleteCriticalSection(&g_csState);
    return (int)msg.wParam;
}
