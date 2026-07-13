.class public Lcom/jukezer/tablet/MainActivity;
.super Landroid/app/Activity;
.implements Landroid/view/View$OnClickListener;

.field private wv:Landroid/webkit/WebView;
.field private et:Landroid/widget/EditText;
.field private prefs:Landroid/content/SharedPreferences;


# ── Constructor ───────────────────────────────────────────────────────
.method public constructor <init>()V
    .registers 1
    invoke-direct {p0}, Landroid/app/Activity;-><init>()V
    return-void
.end method


# ── onCreate ──────────────────────────────────────────────────────────
# .registers 6 => v0..v3 (4 locals) + p0=v4 (this) + p1=v5 (Bundle)
.method protected onCreate(Landroid/os/Bundle;)V
    .registers 6

    invoke-super {p0, p1}, Landroid/app/Activity;->onCreate(Landroid/os/Bundle;)V

    # Suppress title bar (must be before setContentView)
    const/4 v0, 0x1
    invoke-virtual {p0, v0}, Landroid/app/Activity;->requestWindowFeature(I)Z

    # FLAG_FULLSCREEN = 0x400 | FLAG_KEEP_SCREEN_ON = 0x80  →  0x480
    invoke-virtual {p0}, Landroid/app/Activity;->getWindow()Landroid/view/Window;
    move-result-object v0
    const v1, 0x480
    invoke-virtual {v0, v1, v1}, Landroid/view/Window;->setFlags(II)V

    # SharedPreferences (key "jp", mode 0 = PRIVATE)
    const-string v0, "jp"
    const/4 v1, 0x0
    invoke-virtual {p0, v0, v1}, Landroid/app/Activity;->getSharedPreferences(Ljava/lang/String;I)Landroid/content/SharedPreferences;
    move-result-object v0
    iput-object v0, p0, Lcom/jukezer/tablet/MainActivity;->prefs:Landroid/content/SharedPreferences;

    # Read saved server URL (key "u", default null)
    const-string v1, "u"
    const/4 v2, 0x0
    invoke-interface {v0, v1, v2}, Landroid/content/SharedPreferences;->getString(Ljava/lang/String;Ljava/lang/String;)Ljava/lang/String;
    move-result-object v3

    if-eqz v3, :setup
    invoke-direct {p0, v3}, Lcom/jukezer/tablet/MainActivity;->goWebView(Ljava/lang/String;)V
    return-void

    :setup
    invoke-direct {p0}, Lcom/jukezer/tablet/MainActivity;->showSetup()V
    return-void
.end method


# ── showSetup ─────────────────────────────────────────────────────────
# .registers 5 => v0..v3 (4 locals) + p0=v4 (this)
.method private showSetup()V
    .registers 5

    # LinearLayout — vertical, centered
    new-instance v0, Landroid/widget/LinearLayout;
    invoke-direct {v0, p0}, Landroid/widget/LinearLayout;-><init>(Landroid/content/Context;)V
    const/4 v1, 0x1
    invoke-virtual {v0, v1}, Landroid/widget/LinearLayout;->setOrientation(I)V
    const/16 v1, 0x11
    invoke-virtual {v0, v1}, Landroid/widget/LinearLayout;->setGravity(I)V
    const/16 v1, 0x60
    invoke-virtual {v0, v1, v1, v1, v1}, Landroid/widget/LinearLayout;->setPadding(IIII)V
    const v1, 0xFF0D0D0D
    invoke-virtual {v0, v1}, Landroid/view/View;->setBackgroundColor(I)V

    # Title: "JUKEZER"
    new-instance v1, Landroid/widget/TextView;
    invoke-direct {v1, p0}, Landroid/widget/TextView;-><init>(Landroid/content/Context;)V
    const-string v2, "JUKEZER"
    invoke-virtual {v1, v2}, Landroid/widget/TextView;->setText(Ljava/lang/CharSequence;)V
    const v2, 0xFFFF2244
    invoke-virtual {v1, v2}, Landroid/widget/TextView;->setTextColor(I)V
    const/4 v2, 0x2
    const v3, 0x41C00000
    invoke-virtual {v1, v2, v3}, Landroid/widget/TextView;->setTextSize(IF)V
    const/16 v2, 0x11
    invoke-virtual {v1, v2}, Landroid/widget/TextView;->setGravity(I)V
    invoke-virtual {v0, v1}, Landroid/widget/LinearLayout;->addView(Landroid/view/View;)V

    # Subtitle
    new-instance v1, Landroid/widget/TextView;
    invoke-direct {v1, p0}, Landroid/widget/TextView;-><init>(Landroid/content/Context;)V
    const-string v2, "Adresse du serveur  (ex: 192.168.1.x:3000)"
    invoke-virtual {v1, v2}, Landroid/widget/TextView;->setText(Ljava/lang/CharSequence;)V
    const v2, 0xFF888888
    invoke-virtual {v1, v2}, Landroid/widget/TextView;->setTextColor(I)V
    const/16 v2, 0x11
    invoke-virtual {v1, v2}, Landroid/widget/TextView;->setGravity(I)V
    invoke-virtual {v0, v1}, Landroid/widget/LinearLayout;->addView(Landroid/view/View;)V

    # EditText for IP input
    new-instance v1, Landroid/widget/EditText;
    invoke-direct {v1, p0}, Landroid/widget/EditText;-><init>(Landroid/content/Context;)V
    iput-object v1, p0, Lcom/jukezer/tablet/MainActivity;->et:Landroid/widget/EditText;
    const-string v2, "192.168.1.x:3000"
    invoke-virtual {v1, v2}, Landroid/widget/EditText;->setHint(Ljava/lang/CharSequence;)V
    const v2, 0xFFFFFFFF
    invoke-virtual {v1, v2}, Landroid/widget/EditText;->setTextColor(I)V
    const v2, 0xFF666666
    invoke-virtual {v1, v2}, Landroid/widget/EditText;->setHintTextColor(I)V
    const/16 v2, 0x11
    invoke-virtual {v1, v2}, Landroid/widget/EditText;->setGravity(I)V
    invoke-virtual {v0, v1}, Landroid/widget/LinearLayout;->addView(Landroid/view/View;)V

    # Button "Connexion"
    new-instance v1, Landroid/widget/Button;
    invoke-direct {v1, p0}, Landroid/widget/Button;-><init>(Landroid/content/Context;)V
    const-string v2, "Connexion"
    invoke-virtual {v1, v2}, Landroid/widget/Button;->setText(Ljava/lang/CharSequence;)V
    invoke-virtual {v1, p0}, Landroid/view/View;->setOnClickListener(Landroid/view/View$OnClickListener;)V
    invoke-virtual {v0, v1}, Landroid/widget/LinearLayout;->addView(Landroid/view/View;)V

    invoke-virtual {p0, v0}, Landroid/app/Activity;->setContentView(Landroid/view/View;)V
    return-void
.end method


# ── onClick (View.OnClickListener) ───────────────────────────────────
# .registers 7 => v0..v4 (5 locals) + p0=v5 (this) + p1=v6 (View)
.method public onClick(Landroid/view/View;)V
    .registers 7

    # Read and trim EditText value
    iget-object v0, p0, Lcom/jukezer/tablet/MainActivity;->et:Landroid/widget/EditText;
    invoke-virtual {v0}, Landroid/widget/EditText;->getText()Landroid/text/Editable;
    move-result-object v0
    invoke-virtual {v0}, Ljava/lang/Object;->toString()Ljava/lang/String;
    move-result-object v0
    invoke-virtual {v0}, Ljava/lang/String;->trim()Ljava/lang/String;
    move-result-object v0

    invoke-virtual {v0}, Ljava/lang/String;->isEmpty()Z
    move-result v1
    if-nez v1, :end

    # Prepend http:// if not already present
    const-string v1, "http"
    invoke-virtual {v0, v1}, Ljava/lang/String;->startsWith(Ljava/lang/String;)Z
    move-result v2
    if-nez v2, :save

    new-instance v3, Ljava/lang/StringBuilder;
    invoke-direct {v3}, Ljava/lang/StringBuilder;-><init>()V
    const-string v4, "http://"
    invoke-virtual {v3, v4}, Ljava/lang/StringBuilder;->append(Ljava/lang/String;)Ljava/lang/StringBuilder;
    move-result-object v3
    invoke-virtual {v3, v0}, Ljava/lang/StringBuilder;->append(Ljava/lang/String;)Ljava/lang/StringBuilder;
    move-result-object v3
    invoke-virtual {v3}, Ljava/lang/StringBuilder;->toString()Ljava/lang/String;
    move-result-object v0

    :save
    # Persist the URL
    iget-object v1, p0, Lcom/jukezer/tablet/MainActivity;->prefs:Landroid/content/SharedPreferences;
    invoke-interface {v1}, Landroid/content/SharedPreferences;->edit()Landroid/content/SharedPreferences$Editor;
    move-result-object v1
    const-string v2, "u"
    invoke-interface {v1, v2, v0}, Landroid/content/SharedPreferences$Editor;->putString(Ljava/lang/String;Ljava/lang/String;)Landroid/content/SharedPreferences$Editor;
    move-result-object v1
    invoke-interface {v1}, Landroid/content/SharedPreferences$Editor;->apply()V

    invoke-direct {p0, v0}, Lcom/jukezer/tablet/MainActivity;->goWebView(Ljava/lang/String;)V

    :end
    return-void
.end method


# ── goWebView ─────────────────────────────────────────────────────────
# .registers 5 => v0..v2 (3 locals) + p0=v3 (this) + p1=v4 (url)
.method private goWebView(Ljava/lang/String;)V
    .registers 5

    new-instance v0, Landroid/webkit/WebView;
    invoke-direct {v0, p0}, Landroid/webkit/WebView;-><init>(Landroid/content/Context;)V
    iput-object v0, p0, Lcom/jukezer/tablet/MainActivity;->wv:Landroid/webkit/WebView;

    invoke-virtual {v0}, Landroid/webkit/WebView;->getSettings()Landroid/webkit/WebSettings;
    move-result-object v1

    const/4 v2, 0x1
    invoke-virtual {v1, v2}, Landroid/webkit/WebSettings;->setJavaScriptEnabled(Z)V
    invoke-virtual {v1, v2}, Landroid/webkit/WebSettings;->setDomStorageEnabled(Z)V
    invoke-virtual {v1, v2}, Landroid/webkit/WebSettings;->setUseWideViewPort(Z)V
    invoke-virtual {v1, v2}, Landroid/webkit/WebSettings;->setLoadWithOverviewMode(Z)V

    # Disable caching to always get fresh content
    const/4 v2, 0x2
    invoke-virtual {v1, v2}, Landroid/webkit/WebSettings;->setCacheMode(I)V

    # WebViewClient prevents links from opening in external browser
    new-instance v1, Landroid/webkit/WebViewClient;
    invoke-direct {v1}, Landroid/webkit/WebViewClient;-><init>()V
    invoke-virtual {v0, v1}, Landroid/webkit/WebView;->setWebViewClient(Landroid/webkit/WebViewClient;)V

    invoke-virtual {p0, v0}, Landroid/app/Activity;->setContentView(Landroid/view/View;)V
    invoke-virtual {v0, p1}, Landroid/webkit/WebView;->loadUrl(Ljava/lang/String;)V

    return-void
.end method


# ── onBackPressed ─────────────────────────────────────────────────────
# .registers 3 => v0..v1 (2 locals) + p0=v2 (this)
.method public onBackPressed()V
    .registers 3

    iget-object v0, p0, Lcom/jukezer/tablet/MainActivity;->wv:Landroid/webkit/WebView;
    if-eqz v0, :super

    invoke-virtual {v0}, Landroid/webkit/WebView;->canGoBack()Z
    move-result v1
    if-eqz v1, :super

    invoke-virtual {v0}, Landroid/webkit/WebView;->goBack()V
    return-void

    :super
    invoke-super {p0}, Landroid/app/Activity;->onBackPressed()V
    return-void
.end method


# ── onResume / onPause — WebView lifecycle ────────────────────────────
.method protected onResume()V
    .registers 2
    invoke-super {p0}, Landroid/app/Activity;->onResume()V
    iget-object v0, p0, Lcom/jukezer/tablet/MainActivity;->wv:Landroid/webkit/WebView;
    if-eqz v0, :end
    invoke-virtual {v0}, Landroid/webkit/WebView;->onResume()V
    :end
    return-void
.end method

.method protected onPause()V
    .registers 2
    invoke-super {p0}, Landroid/app/Activity;->onPause()V
    iget-object v0, p0, Lcom/jukezer/tablet/MainActivity;->wv:Landroid/webkit/WebView;
    if-eqz v0, :end
    invoke-virtual {v0}, Landroid/webkit/WebView;->onPause()V
    :end
    return-void
.end method
