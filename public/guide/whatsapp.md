# Connect WhatsApp

Without a connection you can try all commands under Simulator. For real phones you need an account for the official WhatsApp Business Platform of Meta. Plan about an hour. Menus at Meta change from time to time; this guide was compared with the pages of Meta in December 2026.

**Nobody has seen this connection work with the live WhatsApp service yet.** It was built after the documentation of Meta and tested with the simulator and a stand-in on a PC. The live test follows when you connect your WhatsApp Business account. Please begin with the free test number of Meta and one or two phones.

## You need

- a Facebook account with which you manage your company at Meta
- a phone number that is not used with WhatsApp yet. A number that is already in use has to be deleted from the WhatsApp app first
- a payment method at Meta: since October 2026 Meta charges a small amount for every delivered message, replies included ([prices](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing/non-template-messages.md))
- a public https address, see [On other devices](devices.md). Enter it in Peoplenest under Company

## 1. Create the app at Meta

1. Open [developers.facebook.com/apps](https://developers.facebook.com/apps) and press "Create App".
2. Choose "Connect with customers through WhatsApp", then your company, and finish.
3. Press "Start using the API". The page "API Setup" shows a test number, the **Phone number ID** and the **WhatsApp Business account ID**. Add your own phone there as an allowed recipient of the test number.

## 2. Get a token that lasts

The token on the page "API Setup" ends after a short time. For daily use:

1. Open the [business settings](https://business.facebook.com/settings), Users, System users, and add one.
2. Press "Assign assets" and give this user full control of your app and of the WhatsApp account.
3. Press "Generate token", choose your app and the longest time offered, and tick `business_management`, `whatsapp_business_messaging` and `whatsapp_business_management`.
4. Copy the token. If it has an end date, put it into your calendar: afterwards Peoplenest cannot send anything until you enter a new one.

You find the **app secret** in the app at Meta under App settings, Basic.

## 3. Enter everything in Peoplenest

1. Open WhatsApp in Peoplenest. Enter the phone number ID, the token and the app secret, and save. They are stored encrypted and never shown again.
2. Press "Test the connection". The name and the number have to appear.

## 4. Let Meta send messages to Peoplenest

1. In the app at Meta open WhatsApp, Configuration.
2. Copy the callback URL and the verify token from Peoplenest, and press "Verify and save". Peoplenest has to be running and reachable.
3. Subscribe to the field `messages` in the list below. No other field is needed.
4. Press "Switch on" in Peoplenest.
5. Link your own phone in your profile and write `help`. Under "Last message from Meta" you see whether something arrived. If only test messages of Meta arrive, check whether the app is published at Meta.

## 5. Use your own number

1. At Meta, add your number on the page "API Setup" and confirm it with the code that Meta sends. Meta also checks the display name.
2. Enter the new phone number ID in Peoplenest.
3. In "Register an own number" enter the WhatsApp Business account ID and a PIN with six digits. Write the PIN down.

## 6. Notices after 24 hours

Meta allows free texts only within 24 hours after a person has written. For later notices create a template in the WhatsApp Manager: category Utility, one variable, for example with this text:

`News from Peoplenest: {{1}} Please answer here or open the application.`

A template must not begin or end with a variable. Enter its name and language in Peoplenest after Meta has approved it. Without a template these notices only appear in the application.

## Understand free sentences with Claude

This is optional. Create a key at [console.anthropic.com](https://console.anthropic.com), enter it on the page WhatsApp and try a sentence. Claude only chooses one of the known commands; Peoplenest checks the rights and asks for confirmation. This was also tested only with a stand-in, not with the real service. Without Claude all commands work as listed in [Every day](daily.md).

## If something does not work

| What you see | What helps |
|---|---|
| Meta cannot verify the address | Is Peoplenest running? Does `https://your-address/healthz` answer on a phone without the company WLAN? |
| No message arrives | Is the field `messages` subscribed? Is the app secret correct? Was the own number registered? |
| "The access token is not valid any more" | Create a new token (step 2) |
| "Recipients must first be added" | You are still using the test number: add the phone at Meta |
| Single messages failed | The page WhatsApp shows the reason and offers "Send again" |
