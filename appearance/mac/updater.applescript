on run
    set homeDir to POSIX path of (path to home folder)
    set appDir to POSIX path of (path to me)
    if appDir does not end with "/" then set appDir to appDir & "/"
    set newApp to homeDir & "Applications/海外集中guard-CC.app"
    set appAlias to missing value
    repeat with candidate in {"/Applications/guardCC.app", homeDir & "Applications/guardCC.app"}
        try
            set appAlias to ((POSIX file (contents of candidate)) as alias)
            exit repeat
        end try
    end repeat
    try
        if appAlias is missing value then set appAlias to choose file with prompt "请选择已安装的 guardCC v0.3.6" of type {"com.apple.application-bundle"}
        set sourceApp to POSIX path of appAlias
        display dialog "即将根据以下应用创建深蓝版副本：" & return & sourceApp & return & return & "新副本位于个人「应用程序」文件夹。两个版本共用现有的 guardCC 配置。" buttons {"取消", "创建深蓝版"} default button "创建深蓝版" cancel button "取消" with title "海外集中guard-CC · 深蓝外观更新"
        set updater to appDir & "Contents/Resources/apply-theme.sh"
        do shell script "/bin/bash " & quoted form of updater & " " & quoted form of sourceApp & " " & quoted form of newApp
        display dialog "深蓝版已就绪。请先退出正在运行的 guardCC，再打开「海外集中guard-CC」。" buttons {"完成", "在 Finder 中显示"} default button "在 Finder 中显示" with title "外观更新完成"
        if button returned of result is "在 Finder 中显示" then
            do shell script "/usr/bin/open -R " & quoted form of newApp
        end if
    on error detail number errorNumber
        if errorNumber is not -128 then display dialog detail buttons {"关闭"} default button "关闭" with icon caution with title "未能完成外观更新"
    end try
end run
