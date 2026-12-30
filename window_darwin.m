//go:build desktop

#import <Cocoa/Cocoa.h>
#include <stdlib.h>

extern char *openMacMode(int native, int *active);
extern char *dashboardURL(void);
extern void stopMac(void);

static NSString *const languageKey = @"WiFiTestLanguage";
static BOOL chinese;
static NSString *ui(NSString *en, NSString *zh) { return chinese ? zh : en; }

// Translate only known launcher messages. Preserve URLs, versions and system diagnostics.
static NSString *detail(NSString *text) {
    if (!chinese || !text.length) return text ?: @"";
    if ([text hasPrefix:@"iPerf3 "])
        return [text stringByReplacingOccurrencesOfString:@"Local dashboard" withString:@"本机控制面板"];
    if ([text hasPrefix:@"Could not listen on :8080."])
        return [text stringByReplacingOccurrencesOfString:@"Could not listen on :8080. Close any other server on this port and try again."
                                              withString:@"无法监听 8080 端口，请停止占用此端口的服务后重试。"];
    NSDictionary *messages = @{
        @"Stop the current mode before switching.": @"请先停止当前模式，再切换模式。",
        @"Unable to locate WiFi Test. Reinstall the app.": @"找不到 WiFi Test，请重新安装应用。",
        @"The dashboard is missing. Reinstall WiFi Test.": @"缺少控制面板，请重新安装 WiFi Test。",
        @"Could not start the local dashboard. Try again.": @"无法启动本机控制面板，请重试。",
        @"Missing iPerf3. Reinstall the app or switch to Browser quick test.": @"找不到 iPerf3，请重新安装应用或切换到浏览器快测。",
        @"No LAN address available. Connect to the network and restart the server.": @"没有可用的局域网地址，请连接网络后重新启动共享。"
    };
    return messages[text] ?: text;
}

@interface WiFiController : NSObject <NSApplicationDelegate> {
    NSWindow *window;
    NSTextField *status, *addresses, *hint;
    NSButton *toggle, *browser, *language;
    NSSegmentedControl *mode;
    NSMenuItem *quitItem, *editItem, *copyItem, *selectAllItem;
    BOOL running, failed;
}
@property(copy) NSString *message;
@end

@implementation WiFiController
- (void)openPage:(id)sender {
    char *url = dashboardURL();
    if (*url) {
        NSString *link = [NSString stringWithUTF8String:url];
        // A fragment stays in the browser and is never sent to the server.
        NSString *choice = [NSUserDefaults.standardUserDefaults stringForKey:languageKey];
        if (choice) link = [link stringByAppendingString:ui(@"#lang=en", @"#lang=zh-Hans")];
        [[NSWorkspace sharedWorkspace] openURL:[NSURL URLWithString:link]];
    }
    free(url);
}

- (void)refreshWindow {
    BOOL native = mode.selectedSegment == 0;
    [mode setLabel:ui(@"Native iPerf3", @"原生 iPerf3") forSegment:0];
    [mode setLabel:ui(@"Browser quick test", @"浏览器快测") forSegment:1];
    language.title = ui(@"中文", @"English");
    browser.title = ui(@"Open browser", @"打开浏览器");
    if (native) {
        hint.stringValue = running ?
            ui(@"Stop the dashboard to switch modes. Closing this window ends all managed tests and listeners.",
               @"切换模式前请先停止控制面板。关闭窗口会结束测试并停止本应用启动的服务。") :
            ui(@"Start the local dashboard to run a test. To accept connections, choose Server and click Start server there.",
               @"启动本机控制面板即可测速。如需接收其他设备的连接，请在“服务端”中点击“启动服务”。");
        status.stringValue = running ? ui(@"Dashboard running", @"控制面板运行中") : ui(@"Dashboard stopped", @"控制面板已停止");
        toggle.title = running ? ui(@"Stop dashboard", @"停止控制面板") : ui(@"Start dashboard", @"启动控制面板");
    } else {
        hint.stringValue = ui(@"On a trusted network, open a LAN address below on another device. Stop sharing to switch modes or close this window to quit.",
                              @"请在可信网络中使用。开启共享后，在其他设备上打开下方的局域网地址。切换模式前请先停止共享。");
        status.stringValue = running ? ui(@"Sharing on your network", @"正在局域网内共享") : ui(@"Sharing stopped", @"共享已停止");
        toggle.title = running ? ui(@"Stop sharing", @"停止共享") : ui(@"Start sharing", @"开始共享");
    }
    if (failed) status.stringValue = ui(@"Could not start", @"启动失败");
    addresses.stringValue = detail(self.message);
    mode.enabled = !running;
    browser.enabled = running;

    quitItem.title = ui(@"Quit WiFi Test", @"退出 WiFi Test");
    editItem.title = editItem.submenu.title = ui(@"Edit", @"编辑");
    copyItem.title = ui(@"Copy", @"复制");
    selectAllItem.title = ui(@"Select All", @"全选");
}

- (void)changeLanguage:(id)sender {
    chinese = !chinese;
    [NSUserDefaults.standardUserDefaults setObject:ui(@"en", @"zh-Hans") forKey:languageKey];
    [self refreshWindow];
}

- (void)selectMode:(id)sender {
    self.message = @"";
    failed = NO;
    [self refreshWindow];
}

- (void)changeState:(id)sender {
    if (running) {
        stopMac();
        running = NO;
        [self selectMode:nil];
        return;
    }
    int active;
    char *text = openMacMode(mode.selectedSegment == 0, &active);
    self.message = [NSString stringWithUTF8String:text];
    free(text);
    running = active != 0;
    failed = !running;
    [self refreshWindow];
    if (running && ![NSProcessInfo.processInfo.arguments containsObject:@"--no-browser"]) [self openPage:nil];
}

- (void)applicationDidFinishLaunching:(NSNotification *)notification {
    NSString *preferred = [NSUserDefaults.standardUserDefaults stringForKey:languageKey] ?: NSLocale.preferredLanguages.firstObject;
    chinese = [preferred.lowercaseString hasPrefix:@"zh"];
    NSMenu *menu = [NSMenu new];
    NSMenuItem *item = [menu addItemWithTitle:@"" action:nil keyEquivalent:@""];
    item.submenu = [NSMenu new];
    quitItem = [item.submenu addItemWithTitle:@"" action:@selector(terminate:) keyEquivalent:@"q"];
    editItem = [menu addItemWithTitle:@"" action:nil keyEquivalent:@""];
    editItem.submenu = [NSMenu new];
    copyItem = [editItem.submenu addItemWithTitle:@"" action:@selector(copy:) keyEquivalent:@"c"];
    selectAllItem = [editItem.submenu addItemWithTitle:@"" action:@selector(selectAll:) keyEquivalent:@"a"];
    NSApp.mainMenu = menu;
    window = [[NSWindow alloc] initWithContentRect:NSMakeRect(0, 0, 512, 352)
        styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable | NSWindowStyleMaskMiniaturizable
        backing:NSBackingStoreBuffered defer:NO];
    window.title = @"WiFi Test";
    window.releasedWhenClosed = NO;
    mode = [NSSegmentedControl segmentedControlWithLabels:@[@"Native iPerf3", @"Browser quick test"]
        trackingMode:NSSegmentSwitchTrackingSelectOne target:self action:@selector(selectMode:)];
    mode.frame = NSMakeRect(24, 294, 464, 32);
    mode.selectedSegment = 0;
    status = [NSTextField labelWithString:@""];
    status.font = [NSFont boldSystemFontOfSize:22];
    status.frame = NSMakeRect(24, 247, 464, 33);
    hint = [NSTextField wrappingLabelWithString:@""];
    hint.frame = NSMakeRect(24, 194, 464, 50);
    addresses = [NSTextField wrappingLabelWithString:@""];
    addresses.selectable = YES;
    addresses.font = [NSFont monospacedSystemFontOfSize:14 weight:NSFontWeightRegular];
    addresses.frame = NSMakeRect(24, 70, 464, 118);
    toggle = [NSButton buttonWithTitle:@"Start dashboard" target:self action:@selector(changeState:)];
    toggle.frame = NSMakeRect(168, 17, 166, 36);
    browser = [NSButton buttonWithTitle:@"Open browser" target:self action:@selector(openPage:)];
    browser.frame = NSMakeRect(338, 17, 154, 36);
    language = [NSButton buttonWithTitle:@"" target:self action:@selector(changeLanguage:)];
    language.frame = NSMakeRect(18, 17, 118, 36);
    for (NSView *view in @[mode,status,hint,addresses,toggle,browser,language]) [window.contentView addSubview:view];
    [window center];
    [window makeKeyAndOrderFront:nil];
    [NSApp activateIgnoringOtherApps:YES];
    [self selectMode:nil];
}

- (BOOL)applicationShouldTerminateAfterLastWindowClosed:(NSApplication *)app { return YES; }
- (void)applicationWillTerminate:(NSNotification *)notification { stopMac(); }
@end

static void terminateOnMain(void *context) { [NSApp terminate:nil]; }

void quitWindow(void) {
    dispatch_async_f(dispatch_get_main_queue(), NULL, terminateOnMain);
}

void wifiWindow(void) {
    @autoreleasepool {
        NSApplication *app = [NSApplication sharedApplication];
        [app setActivationPolicy:NSApplicationActivationPolicyRegular];
        WiFiController *controller = [WiFiController new];
        app.delegate = controller;
        [app run];
    }
}
