//go:build desktop

#import <Cocoa/Cocoa.h>
#include <stdlib.h>

extern char *openMacMode(int native, int *active);
extern char *dashboardURL(void);
extern void stopMac(void);

@interface WiFiController : NSObject <NSApplicationDelegate> {
    NSWindow *window;
    NSTextField *status, *addresses, *hint;
    NSButton *toggle, *browser;
    NSSegmentedControl *mode;
    BOOL running;
}
@end

@implementation WiFiController
- (void)openPage:(id)sender {
    char *url = dashboardURL();
    if (*url) [[NSWorkspace sharedWorkspace] openURL:[NSURL URLWithString:[NSString stringWithUTF8String:url]]];
    free(url);
}

- (void)selectMode:(id)sender {
    BOOL native = mode.selectedSegment == 0;
    hint.stringValue = native ?
        @"Start the local dashboard to run a test. To accept connections, choose Server and click Start server there." :
        @"On a trusted network, open a LAN address below on another device. Stop sharing to switch modes or close this window to quit.";
    status.stringValue = native ? @"Dashboard stopped" : @"Sharing stopped";
    toggle.title = native ? @"Start dashboard" : @"Start sharing";
    addresses.stringValue = @"";
    mode.enabled = YES;
    browser.enabled = NO;
}

- (void)changeState:(id)sender {
    if (running) {
        stopMac();
        running = NO;
        [self selectMode:nil];
        return;
    }
    int active;
    BOOL native = mode.selectedSegment == 0;
    char *text = openMacMode(native, &active);
    addresses.stringValue = [NSString stringWithUTF8String:text];
    free(text);
    if (!active) {
        status.stringValue = @"Could not start";
        return;
    }
    running = YES;
    status.stringValue = native ? @"Dashboard running" : @"Sharing on your network";
    if (native) hint.stringValue = @"Stop the dashboard to switch modes. Closing this window ends all managed tests and listeners.";
    toggle.title = native ? @"Stop dashboard" : @"Stop sharing";
    browser.enabled = YES;
    mode.enabled = NO;
    if (![NSProcessInfo.processInfo.arguments containsObject:@"--no-browser"]) [self openPage:nil];
}

- (void)applicationDidFinishLaunching:(NSNotification *)notification {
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
    for (NSView *view in @[mode,status,hint,addresses,toggle,browser]) [window.contentView addSubview:view];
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
        NSMenu *menu = [NSMenu new];
        NSMenuItem *item = [menu addItemWithTitle:@"" action:nil keyEquivalent:@""];
        item.submenu = [NSMenu new];
        [item.submenu addItemWithTitle:@"Quit WiFi Test" action:@selector(terminate:) keyEquivalent:@"q"];
        NSMenuItem *edit = [menu addItemWithTitle:@"Edit" action:nil keyEquivalent:@""];
        edit.submenu = [[NSMenu alloc] initWithTitle:@"Edit"];
        [edit.submenu addItemWithTitle:@"Copy" action:@selector(copy:) keyEquivalent:@"c"];
        [edit.submenu addItemWithTitle:@"Select All" action:@selector(selectAll:) keyEquivalent:@"a"];
        app.mainMenu = menu;
        [app run];
    }
}
