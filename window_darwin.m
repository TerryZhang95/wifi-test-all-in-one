//go:build desktop

#import <Cocoa/Cocoa.h>
#include <stdlib.h>

extern char *toggleServer(int *active);

@interface WiFiController : NSObject <NSApplicationDelegate> {
    NSWindow *window;
    NSTextField *status, *addresses;
    NSButton *toggle, *browser;
}
@end

@implementation WiFiController
- (void)openPage:(id)sender {
    [[NSWorkspace sharedWorkspace] openURL:[NSURL URLWithString:@"http://127.0.0.1:8080/"]];
}

- (void)changeState:(id)sender {
    int active;
    char *text = toggleServer(&active);
    addresses.stringValue = [NSString stringWithUTF8String:text];
    free(text);
    status.stringValue = active ? @"Server running" : @"Server stopped";
    toggle.title = active ? @"Stop Server" : @"Start Server";
    browser.enabled = active;
    if (active) [self openPage:nil];
}

- (void)applicationDidFinishLaunching:(NSNotification *)notification {
    window = [[NSWindow alloc] initWithContentRect:NSMakeRect(0, 0, 480, 315)
        styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable | NSWindowStyleMaskMiniaturizable
        backing:NSBackingStoreBuffered defer:NO];
    window.title = @"WiFi Test";
    window.releasedWhenClosed = NO;
    status = [NSTextField labelWithString:@""];
    status.font = [NSFont boldSystemFontOfSize:22];
    status.frame = NSMakeRect(24, 257, 425, 33);
    NSTextField *hint = [NSTextField wrappingLabelWithString:
        @"Use only on a trusted network. Open a matching LAN address on your phone. Closing this window stops the server."];
    hint.frame = NSMakeRect(24, 204, 430, 48);
    addresses = [NSTextField wrappingLabelWithString:@""];
    addresses.selectable = YES;
    addresses.font = [NSFont monospacedSystemFontOfSize:14 weight:NSFontWeightRegular];
    addresses.frame = NSMakeRect(24, 72, 432, 126);
    toggle = [NSButton buttonWithTitle:@"Start Server" target:self action:@selector(changeState:)];
    toggle.frame = NSMakeRect(177, 17, 137, 36);
    browser = [NSButton buttonWithTitle:@"Open Browser" target:self action:@selector(openPage:)];
    browser.frame = NSMakeRect(312, 17, 151, 36);
    for (NSView *view in @[status,hint,addresses,toggle,browser]) [window.contentView addSubview:view];
    [window center];
    [window makeKeyAndOrderFront:nil];
    [NSApp activateIgnoringOtherApps:YES];
    [self changeState:nil];
}

- (BOOL)applicationShouldTerminateAfterLastWindowClosed:(NSApplication *)app { return YES; }
@end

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
