#import "MainView.h"
#import "Core.h"

@interface Scene : UIResponder <UIWindowSceneDelegate>
@property (nonatomic) UIWindow *window;
@end

@implementation Scene {
    UIBackgroundTaskIdentifier task;
}

- (void)scene:(UIScene *)scene willConnectToSession:(UISceneSession *)s options:(UISceneConnectionOptions *)o {
    self.window = [[UIWindow alloc] initWithWindowScene:(UIWindowScene *)scene];
    self.window.backgroundColor = Core.page;
    self.window.rootViewController = [MainView new];
    [self.window makeKeyAndVisible];
}

- (void)sceneDidEnterBackground:(UIScene *)s {
    [Core.view run:@"window.__background&&window.__background()"];
    [Core notify:@"save" with:nil];
    // 向系统要一点时间：把没存的存好，正在下载的再走一段
    UIApplication *app = UIApplication.sharedApplication;
    [self over];
    task = [app beginBackgroundTaskWithExpirationHandler:^{ [self over]; }];
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (Core.busy ? 28 : 3) * NSEC_PER_SEC), dispatch_get_main_queue(), ^{ [self over]; });
}

- (void)over {
    if (!task) return;
    [UIApplication.sharedApplication endBackgroundTask:task];
    task = UIBackgroundTaskInvalid;
}

/// 在后台停久了，系统会收走程序开着的端口：回来时让主程序检查一遍，没了的重新打开
- (void)sceneWillEnterForeground:(UIScene *)s {
    [self over];
    [Core notify:@"resume" with:nil];
    [Core.view run:@"window.__foreground&&window.__foreground()"];
}
@end

@interface App : UIResponder <UIApplicationDelegate>
@end
@implementation App
- (UISceneConfiguration *)application:(UIApplication *)a configurationForConnectingSceneSession:(UISceneSession *)s options:(UISceneConnectionOptions *)o {
    UISceneConfiguration *c = [[UISceneConfiguration alloc] initWithName:nil sessionRole:s.role];
    c.delegateClass = Scene.class;
    return c;
}
@end

int main(int argc, char *argv[]) {
    @autoreleasepool { return UIApplicationMain(argc, argv, nil, NSStringFromClass(App.class)); }
}
