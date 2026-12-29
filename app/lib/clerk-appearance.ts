// Shared look for Clerk's <SignIn /> and <SignUp /> on the auth pages.
// Every control (Google button, inputs, primary button) is the same 48px pill so the form reads as one column.
// `!` (important) is used where Clerk's own styles would otherwise win.

const BRAND = "#cc5f6d";

export const authAppearance = {
    variables: {
        colorPrimary: BRAND,
        colorText: "#111827",
        colorTextSecondary: "#6b7280",
        fontSize: "15px",
    },
    elements: {
        rootBox: "w-full max-w-none flex justify-center",
        cardBox: "w-full max-w-none !shadow-none !border-0 !rounded-none",
        card: "!shadow-none w-full max-w-none !bg-transparent !p-0 flex flex-col !gap-6",
        header: "hidden",
        main: "w-full px-1 !gap-6",

        // "Continue with Google"
        socialButtons: "w-full",
        socialButtonsBlockButton:
            "!relative !h-12 w-full !rounded-full !border !border-gray-300 !bg-white !shadow-sm " +
            "hover:!bg-gray-50 hover:!border-gray-400 hover:!shadow-md " +
            "focus-visible:!ring-2 focus-visible:!ring-[#cc5f6d]/40 transition-all",
        socialButtonsBlockButtonText: "!text-[15px] !font-semibold !text-gray-800",
        socialButtonsProviderIcon: "!w-5 !h-5",
        socialButtonsBlockButtonArrow: "hidden",
        // Clerk's "Last used" badge (the method used last time on this browser): a small pill inside the
        // button's right edge instead of a clipped tag on its top border. Hidden on narrow phones, where it
        // would overlap the button text.
        lastAuthenticationStrategyBadge:
            "!absolute !top-1/2 !-translate-y-1/2 !right-4 !m-0 !rounded-full !border !border-rose-100 !bg-rose-50 " +
            "!px-2.5 !py-0.5 !text-[11px] !font-semibold !leading-4 !text-[#cc5f6d] !shadow-none max-sm:!hidden",

        // "or" divider
        dividerRow: "!my-0",
        dividerLine: "!bg-gray-200",
        dividerText: "!text-xs !font-semibold !uppercase !tracking-[0.2em] !text-gray-400 !px-3",

        // Email / password fields
        formFieldRow: "!mb-0",
        formFieldLabel: "!text-sm !font-semibold !text-gray-700 ml-4 !mb-1.5 block",
        formFieldInput:
            "!h-12 !min-h-[3rem] !max-h-none !py-3 !rounded-full !border !border-gray-300 !px-5 w-full box-border !text-[15px] !shadow-none " +
            "focus:!border-[#cc5f6d] focus:!ring-2 focus:!ring-[#cc5f6d]/25 transition-all",
        formFieldAction: "!text-sm !font-semibold !text-[#cc5f6d] mr-2",
        formFieldInputShowPasswordButton: "mr-2",

        // "Continue"
        formButtonPrimary:
            "!h-12 w-full !rounded-full !bg-[#cc5f6d] hover:!bg-[#b04b58] !text-white !text-base !font-semibold " +
            "!shadow-md hover:!shadow-lg !normal-case transition-all",

        // Footer ("Don't have an account? Sign up")
        footer: "!bg-none !bg-transparent !border-0 !pt-2 !shadow-none",
        footerAction: "justify-center",
        footerActionText: "!text-sm !text-gray-500",
        footerActionLink: "!text-sm !font-semibold !text-[#cc5f6d] hover:!text-[#b04b58]",

        // Email code screen
        identityPreview: "!rounded-full !border-gray-200",
        identityPreviewEditButton: "!text-[#cc5f6d]",
        otpCodeField: "flex justify-center w-full",
        otpCodeFieldInputs: "flex justify-center gap-3 w-full",
        otpCodeFieldInput:
            "!w-12 !h-12 text-center !text-xl !font-bold !border !border-gray-300 !rounded-xl " +
            "focus:!border-[#cc5f6d] focus:!ring-2 focus:!ring-[#cc5f6d]/30",
        formResendCodeLink: "!text-[#cc5f6d] !font-semibold",
    },
};
